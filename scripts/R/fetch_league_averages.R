#!/usr/bin/env Rscript
# Fetches basketball-reference's PLAYER season-totals page for each season and
# derives the league-wide rates the VA formula needs, merging into
# app/data/league-averages.json. Existing entries are preserved unless
# --force is passed.
#
#   Rscript scripts/R/fetch_league_averages.R 1979-80
#   Rscript scripts/R/fetch_league_averages.R 1970-71 1995-96 --force
#
# Why the player-totals page (NBA_<year>_totals.html) and not the season
# index's team-totals table: (1) the per-minute baselines are minutes-weighted
# MEDIAN player rates (see scrape_common.R::lga_from_players), which need
# per-player rows, not team sums; (2) the team table's id/layout churned
# across eras and the old fallback quietly matched the wrong table, leaving
# 1996-97+ baselines on a different definition than earlier seasons. This is
# the exact page the regular-season bake already parses correctly, and a
# plausibility gate refuses to write junk if the layout ever shifts again.

source(file.path(dirname(sub("^--file=", "",
  grep("^--file=", commandArgs(FALSE), value = TRUE)[1])), "scrape_common.R"))

args <- commandArgs(trailingOnly = TRUE)
force <- "--force" %in% args
positional <- args[!grepl("^--", args)]
if (length(positional) < 1 || length(positional) > 2) {
  stop("Usage: Rscript fetch_league_averages.R <startSeason> [endSeason] [--force]")
}
start_season <- positional[1]
end_season   <- if (length(positional) >= 2) positional[2] else positional[1]
SEASON_RE <- "^[0-9]{4}-[0-9]{2}$"
for (s in c(start_season, end_season)) {
  if (!grepl(SEASON_RE, s)) stop(sprintf('Bad season "%s" - expected YYYY-YY', s))
}
start_year <- as.integer(substr(start_season, 1, 4))
end_year   <- as.integer(substr(end_season, 1, 4))
if (end_year < start_year) {
  stop(sprintf("endSeason (%s) is before startSeason (%s)", end_season, start_season))
}

# Locate the per-player season-totals table (same id list the regular-season
# bake in fetch_historical.R uses).
find_totals_table <- function(doc) {
  for (id in c("totals_stats", "players_totals", "totals", "per_game_stats")) {
    t <- xml2::xml_find_first(doc, sprintf("//table[@id='%s']", id))
    if (!inherits(t, "xml_missing")) return(t)
  }
  for (t in xml2::xml_find_all(doc, "//table")) {
    head <- xml2::xml_find_first(t, ".//thead")
    if (inherits(head, "xml_missing")) next
    hp <- !inherits(xml2::xml_find_first(head, ".//*[@data-stat='pts']"), "xml_missing")
    hg <- !inherits(xml2::xml_find_first(head, ".//*[@data-stat='g']"),   "xml_missing")
    hm <- !inherits(xml2::xml_find_first(head, ".//*[@data-stat='mp']"),  "xml_missing")
    if (hp && hg && hm) return(t)
  }
  NULL
}

# Every player's season row, one per player: traded players appear as
# per-team rows plus a TOT aggregate, so keep the first row per player (BR
# lists TOT first). Per-player rows (not just sums) because the per-minute
# baselines are minutes-weighted MEDIANS.
fetch_league_players <- function(season) {
  year_end <- season_end_year(season)
  url <- sprintf("https://www.basketball-reference.com/leagues/NBA_%d_totals.html", year_end)
  message(sprintf("Fetching %s", url))
  doc <- parse_html_uncommented(throttled_fetch(url))
  table <- find_totals_table(doc)
  if (is.null(table)) stop("player totals table not found")

  seen <- new.env(parent = emptyenv())
  players <- list()
  for (tr in xml2::xml_find_all(table, ".//tbody/tr")) {
    cls <- xml2::xml_attr(tr, "class")
    if (!is.na(cls) && grepl("thead", cls)) next
    name <- cell_text(tr, c("player", "name_display", "name"))
    if (!nzchar(name) || grepl("league average", name, ignore.case = TRUE)) next
    href <- xml2::xml_attr(xml2::xml_find_first(tr, ".//a[contains(@href,'/players/')]"), "href")
    key <- if (!is.na(href)) href else name
    if (!is.null(seen[[key]])) next
    seen[[key]] <- TRUE
    mp <- num(cell_text(tr, c("mp", "mp_total")))
    if (mp <= 0) next
    players[[length(players) + 1]] <- list(
      mp = mp,
      pts = num(cell_text(tr, "pts")), ast = num(cell_text(tr, "ast")),
      stl = num(cell_text(tr, "stl")), blk = num(cell_text(tr, "blk")),
      tov = num(cell_text(tr, "tov")), drb = num(cell_text(tr, "drb")),
      orb = num(cell_text(tr, "orb")), fgm = num(cell_text(tr, "fg")),
      fga = num(cell_text(tr, "fga")), tpm = num(cell_text(tr, "fg3")),
      tpa = num(cell_text(tr, "fg3a")), ftm = num(cell_text(tr, "ft")),
      fta = num(cell_text(tr, "fta"))
    )
  }
  # The 1950s league had eight or nine teams and ~90 players a season.
  if (length(players) < (if (year_end < 1962) 60 else 100)) {
    stop(sprintf("only %d player rows parsed; table layout may have changed", length(players)))
  }
  players
}

# The league's summed TEAM turnovers, from the season page's Team Totals
# table. Only read for a season whose players' turnovers were not recorded
# (1973-74 to 1976-77): it counts possessions so points per possession can be
# priced. NULL when the table has no turnover column (before 1970-71).
fetch_league_team_tov <- function(season) {
  year_end <- season_end_year(season)
  url <- sprintf("https://www.basketball-reference.com/leagues/NBA_%d.html", year_end)
  message(sprintf("Fetching %s (team turnovers)", url))
  doc <- parse_html_uncommented(throttled_fetch(url))
  table <- xml2::xml_find_first(doc, "//table[@id='totals-team']")
  if (inherits(table, "xml_missing")) stop("team totals table not found")
  total <- 0; teams <- 0
  for (tr in xml2::xml_find_all(table, ".//tbody/tr")) {
    name <- cell_text(tr, c("team", "team_name"))
    if (!nzchar(name) || grepl("league average", name, ignore.case = TRUE)) next
    tov <- cell_text(tr, "tov")
    if (!nzchar(trimws(tov))) next
    total <- total + num(tov)
    teams <- teams + 1
  }
  if (teams == 0) return(NULL)
  if (teams < 8) stop(sprintf("only %d team turnover rows parsed; layout may have changed", teams))
  total
}

main <- function() {
  existing <- load_league_averages()
  seasons <- vapply(start_year:end_year, make_season, character(1))

  added <- 0; skipped <- 0; failed <- 0
  for (season in seasons) {
    if (!is.null(existing[[season]]) && !force) {
      message(sprintf("  Skipping %s (already present; pass --force to overwrite)", season))
      skipped <- skipped + 1
      next
    }
    # tryCatch RETURNS the rates (NULL on failure); assignment happens out
    # here in main's own scope. (`<<-` inside the expression searches from
    # the global env and misses main's locals — "object not found".)
    res <- tryCatch({
      if (season_end_year(season) < 1952) {
        stop("player minutes were not recorded before 1951-52; VA is priced per minute")
      }
      players <- fetch_league_players(season)
      mp <- vapply(players, function(p) p$mp, numeric(1))
      st <- function(k) vapply(players, function(p) p[[k]], numeric(1))
      # Team turnovers only matter where the rebound split exists (1973-74
      # on): before it, possessions can't be counted either way.
      needs_team_tov <- !stat_recorded(st("tov"), mp) &&
        stat_recorded(st("drb"), mp) && stat_recorded(st("orb"), mp)
      team_tov <- if (needs_team_tov) fetch_league_team_tov(season) else NULL
      lga <- lga_from_players(players, team_tov)
      if (!lga_plausible(lga, season)) {
        stop(sprintf("implausible laPTSperM=%.4f (outside the plausible band); refusing to write",
                     lga$laPTSperM))
      }
      message(sprintf("  ok %s - laPTSperM=%.3f, la3P=%.3f, laFG=%.3f",
                      season, lga$laPTSperM, lga$la3P, lga$laFG))
      lga
    }, error = function(e) {
      message(sprintf("  x %s - %s", season, conditionMessage(e)))
      NULL
    })
    if (!is.null(res)) {
      existing[[season]] <- res
      added <- added + 1
    } else {
      failed <- failed + 1
    }
  }

  # Sort keys for a clean diff.
  existing <- existing[order(names(existing))]
  write_json_pretty(existing, LGA_PATH)
  message(sprintf("Wrote %s (%d seasons; +%d new, %d skipped, %d failed)",
                  LGA_PATH, length(existing), added, skipped, failed))
}

main()
