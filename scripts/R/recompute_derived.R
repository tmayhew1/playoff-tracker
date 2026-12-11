#!/usr/bin/env Rscript
# Rebuilds every DERIVED number from the baked RAW data, no network needed:
#
#   1. league-averages.json — for each season with a regular-season-<season>.json,
#      the league rates are recomputed by summing that file's player totals.
#      (Those files are parsed from BR's player-totals page and verified
#      accurate; entries for seasons without a regular-season bake are left
#      untouched.)
#   1b. playoff-league-averages.json — the same baselines measured over PLAYOFF
#      minutes, rebuilt from each leaderboard file's own player rows. Derived
#      from data already on disk, like everything else here.
#   2. leaderboard-<season>.json — each player's va/eff and each game's va are
#      recomputed from the file's own raw stats against the (possibly just
#      corrected) season baselines, and players are re-sorted by va. Playoff
#      lines are scored against the BLENDED playoff baseline (spec §4.8), which
#      is why step 1b has to run first.
#
# Exists because the historical baselines mixed two definitions across eras
# (aggregate means before 1996-97, per-player rates after), which made
# cross-era VA comparisons apples-to-oranges. The single definition now lives
# in scrape_common.R::lga_from_players (minutes-weighted MEDIAN per-minute
# rates; aggregate shooting ratios); running this after each daily bake keeps
# baselines and baked VA permanently consistent with the raw data.
#
#   Rscript scripts/R/recompute_derived.R
#
# Idempotent: a second run is a no-op.

source(file.path(dirname(sub("^--file=", "",
  grep("^--file=", commandArgs(FALSE), value = TRUE)[1])), "scrape_common.R"))

rs_season_of <- function(f) sub("^regular-season-(.*)\\.json$", "\\1", f)
lb_season_of <- function(f) sub("^leaderboard-(.*)\\.json$", "\\1", f)

# --- 1. League averages from regular-season player sums ---------------------
rebuild_lga <- function() {
  existing <- load_league_averages()
  files <- list.files(DATA_DIR, pattern = "^regular-season-[0-9]{4}-[0-9]{2}\\.json$")
  changed <- 0
  for (f in files) {
    season <- rs_season_of(f)
    d <- jsonlite::fromJSON(file.path(DATA_DIR, f), simplifyVector = FALSE)
    # A 1973-77 entry carries the league's team turnovers (fetched by
    # fetch_league_averages.R) to price possessions; the player rows can't
    # rebuild it, so hand it back in.
    lga <- lga_from_players(d$players, existing[[season]]$tovTeam)
    if (!lga_plausible(lga, season)) {
      message(sprintf("  !! %s: rebuilt laPTSperM=%.4f implausible - keeping old entry", season, lga$laPTSperM))
      next
    }
    old <- existing[[season]]
    old_rate <- if (!is.null(old)) old$laPTSperM else NA
    if (is.na(old_rate) || abs(old_rate - lga$laPTSperM) > 1e-12) {
      message(sprintf("  %s: laPTSperM %s -> %.4f", season,
                      if (is.na(old_rate)) "(none)" else sprintf("%.4f", old_rate), lga$laPTSperM))
      changed <- changed + 1
    }
    # zoneFG (shot-distance league averages) isn't derived here - it comes
    # from fetch_shooting_splits.R's own scrape - so carry it through rather
    # than dropping it on every rebuild.
    if (!is.null(old$zoneFG)) lga$zoneFG <- old$zoneFG
    existing[[season]] <- lga
  }
  existing <- existing[order(names(existing))]
  write_json_pretty(existing, LGA_PATH)
  message(sprintf("league-averages.json: %d season(s) updated (of %d rs files)", changed, length(files)))
  existing
}

# --- 1b. Playoff league averages from the playoff rows ----------------------
# The playoff field is its own league (spec §4.8), and the leaderboard files
# already carry every playoff player's totals, so this needs no network. A
# season still mid-playoffs is measured over the games played so far, exactly
# the way an in-progress regular season is - the baseline firms up as the
# bracket does.
rebuild_playoff_lga <- function() {
  existing <- load_playoff_league_averages()
  files <- list.files(DATA_DIR, pattern = "^leaderboard-[0-9]{4}-[0-9]{2}\\.json$")
  built <- 0
  for (f in files) {
    season <- lb_season_of(f)
    d <- jsonlite::fromJSON(file.path(DATA_DIR, f), simplifyVector = FALSE)
    rows <- Filter(function(p) (as.numeric(p$mp %||% 0)) > 0, d$players)
    # A handful of rows is not a league; leave the season absent so the blend
    # falls back to the regular season rather than inventing a bar.
    if (length(rows) < 50) next
    lga <- po_lga_from_players(rows)
    # Same band the regular-season bake refuses to write outside of, widened at
    # the bottom because playoff scoring genuinely runs below its season's.
    if (is.null(lga$laPTSperM) || lga$laPTSperM <= 0.30 || lga$laPTSperM >= 0.52) {
      message(sprintf("  !! %s: playoff laPTSperM=%.4f implausible - skipping", season, lga$laPTSperM %||% 0))
      next
    }
    # zoneFG comes from fetch_shooting_splits.R's own scrape (the `po` side of
    # shooting-<season>.json), not from here, so carry any existing one through
    # rather than dropping it on every rebuild.
    if (!is.null(existing[[season]]$zoneFG)) lga$zoneFG <- existing[[season]]$zoneFG
    lga$mp <- sum(vapply(rows, function(p) as.numeric(p$mp %||% 0), numeric(1)))
    lga$players <- length(rows)
    existing[[season]] <- lga
    built <- built + 1
  }
  existing <- existing[order(names(existing))]
  write_json_pretty(existing, PO_LGA_PATH)
  message(sprintf("playoff-league-averages.json: %d season(s) measured", built))
  existing
}

# --- 2. Baked VA in the leaderboards ----------------------------------------
recompute_leaderboards <- function(lgas, po_lgas) {
  files <- list.files(DATA_DIR, pattern = "^leaderboard-[0-9]{4}-[0-9]{2}\\.json$")
  touched <- 0
  for (f in files) {
    season <- lb_season_of(f)
    # Playoff lines against the blended playoff baseline (spec §4.8). The
    # plausibility gate stays on the REGULAR-SEASON entry: it is the half that
    # has to be trustworthy for the blend to mean anything, and a season with no
    # playoff entry blends to the regular season unchanged.
    lga <- blend_playoff_lga(lgas[[season]], po_lgas[[season]])
    if (!lga_plausible(lgas[[season]], season)) {
      # No trustworthy baseline (e.g. seasons still waiting on a regular-season
      # bake) - leave the file for the daily backfill to re-bake properly.
      message(sprintf("  skip %s - no plausible baseline yet", season))
      next
    }
    path <- file.path(DATA_DIR, f)
    d <- jsonlite::fromJSON(path, simplifyVector = FALSE)
    before <- vapply(d$players, function(p) p$va %||% 0, numeric(1))
    d$players <- lapply(d$players, function(p) {
      vp <- value_add_parts(p, lga)
      p$va <- vp$va
      p$eff <- vp$efficiency
      p$games <- lapply(p$games, function(g) {
        # Sat-out placeholder rows keep va = NULL.
        if (is.null(g$va) || is.null(g$mp) || (g$mp %||% 0) <= 0) return(g)
        g$va <- value_add_parts(g, lga)$va
        g
      })
      p
    })
    d$players <- d$players[order(-vapply(d$players, function(p) p$va, numeric(1)))]
    after <- sort(vapply(d$players, function(p) p$va, numeric(1)), decreasing = TRUE)
    if (max(abs(sort(before, decreasing = TRUE) - after)) > 1e-9) {
      write_json_pretty(d, path)
      touched <- touched + 1
      message(sprintf("  %s: baked VA recomputed (top now %.1f)", season, after[1]))
    }
  }
  message(sprintf("leaderboards: %d file(s) rewritten (of %d)", touched, length(files)))
}

# --- 3. Team defensive context in def-ratings.json --------------------------
# For each season, aggregate the roster into per-team context the app's
# D-Rating composite needs:
#   drtg  — minutes-weighted mean of the members' individual DRtg (this
#           reconstructs the team's defensive rating: Oliver's player DRtg
#           is centered on the team's),
#   stlpm / blkpm — the team's steals and blocks per player-minute, kept
#           separate so the app can weight blocks by that season's
#           laDRBrate (the same valuation VA gives them: a block only ends
#           the possession when the defense rebounds it) when computing
#           each player's stock-rate share of the team's edge,
#   g     — the team's games, read as the most any one member played. The
#           app divides a player's own games by it to weight the team terms
#           by how much of the season he was there for (defense.js's
#           teamCoverageW): the season line is a claim about G games and an
#           11-game player has only 11 games of evidence that it describes
#           his minutes. Roster max rather than a schedule constant because
#           it is right for a season still in progress and for the 66- and
#           72-game years, and the weight barely moves if the team had no
#           iron-man (MEM 2025-26: 72 vs 82 shifts it by 0.006).
# "team" comes from the regular-season bake, "teamPo" from the playoff
# leaderboard roster. Derived data, no network; fetch_def_ratings.R only
# writes rs/po, so this pass (re)builds the team maps after every bake.
DEF_PATH <- file.path(DATA_DIR, "def-ratings.json")

def_team_map <- function(players, ratings) {
  acc <- list()
  for (p in players) {
    t <- as.character(p$team %||% "")
    mp <- as.numeric(p$mp %||% 0)
    # Multi-team aggregate rows (2TM/3TM/TOT) carry no single team context.
    if (!nzchar(t) || grepl("TM$", t) || t == "TOT" || mp <= 0) next
    a <- acc[[t]]
    if (is.null(a)) a <- c(0, 0, 0, 0, 0, 0)  # drtg*mp, rated mp, stl, blk, all mp, max g
    v <- ratings[[as.character(p$slug %||% "")]]
    if (!is.null(v)) { a[1] <- a[1] + as.numeric(v) * mp; a[2] <- a[2] + mp }
    a[3] <- a[3] + as.numeric(p$stl %||% 0)
    a[4] <- a[4] + as.numeric(p$blk %||% 0)
    a[5] <- a[5] + mp
    # Regular-season rows carry games as `g`, playoff leaderboard rows as `gp`.
    a[6] <- max(a[6], as.numeric(p$g %||% p$gp %||% 0))
    acc[[t]] <- a
  }
  out <- list()
  for (t in sort(names(acc))) {
    a <- acc[[t]]
    if (a[2] <= 0 || a[5] <= 0) next
    row <- list(drtg = a[1] / a[2], stlpm = a[3] / a[5], blkpm = a[4] / a[5])
    if (a[6] > 0) row$g <- a[6]
    out[[t]] <- row
  }
  out
}

rebuild_def_teams <- function() {
  if (!file.exists(DEF_PATH)) {
    message("def-ratings.json not baked yet - skipping team maps")
    return(invisible())
  }
  defs <- jsonlite::fromJSON(DEF_PATH, simplifyVector = FALSE)
  touched <- 0
  for (season in names(defs)) {
    entry <- defs[[season]]
    rs_path <- file.path(DATA_DIR, sprintf("regular-season-%s.json", season))
    lb_path <- file.path(DATA_DIR, sprintf("leaderboard-%s.json", season))
    if (file.exists(rs_path) && !is.null(entry$rs)) {
      rs <- jsonlite::fromJSON(rs_path, simplifyVector = FALSE)
      entry$team <- def_team_map(rs$players, entry$rs)
      touched <- touched + 1
    }
    if (file.exists(lb_path) && !is.null(entry$po)) {
      lb <- jsonlite::fromJSON(lb_path, simplifyVector = FALSE)
      entry$teamPo <- def_team_map(lb$players, entry$po)
    }
    defs[[season]] <- entry
  }
  write_json_pretty(defs, DEF_PATH)
  message(sprintf("def-ratings.json: team context rebuilt for %d season(s)", touched))
}

# --- 4. Round labels in history/leaderboard ---------------------------------
# A round label is DERIVED data -- it was being computed from a series' index
# under an 8-4-2-1 assumption, which is wrong for the 12-team brackets of
# 1980-81 through 1982-83 (those ran 4-4-2-1, so their Conference Finals and
# Finals were labelled r1/r2 and the app rendered those rounds empty).
# derive_rounds() in scrape_common.R reads the bracket off the games instead.
#
# Re-deriving here rather than re-scraping: the raw games are already on disk
# and correct, and a BR re-fetch would rewrite unrelated formatting.
rebuild_rounds <- function() {
  files <- list.files(DATA_DIR, pattern = "^history-[0-9]{4}-[0-9]{2}\\.json$")
  touched <- 0; relabelled <- 0
  for (f in files) {
    season <- sub("^history-(.*)\\.json$", "\\1", f)
    hpath <- file.path(DATA_DIR, f)
    h <- jsonlite::fromJSON(hpath, simplifyVector = FALSE)
    if (length(h$series) == 0) next

    # derive_rounds wants $games[[k]]$date; history carries gameCode instead.
    as_input <- lapply(h$series, function(s) list(games = lapply(s$games, function(g) list(
      date = g$gameCode, home = g$home, away = g$away))))
    shape <- tryCatch(derive_rounds(as_input),
                      error = function(e) { message(sprintf("  !! %s: %s", season, conditionMessage(e))); NULL })
    if (is.null(shape)) next
    if (shape$depth != 4L) message(sprintf("  note %s: bracket depth %d", season, shape$depth))

    changed <- 0
    for (i in seq_along(h$series)) {
      want <- paste0("r", shape$round[i])
      if (!identical(h$series[[i]]$round, want)) { h$series[[i]]$round <- want; changed <- changed + 1 }
    }
    if (changed > 0) {
      write_json_pretty(h, hpath)
      touched <- touched + 1; relabelled <- relabelled + changed
      message(sprintf("  %s: %d series relabelled", season, changed))
    }

    # The leaderboard's series[] carries the same rounds as integers.
    lpath <- file.path(DATA_DIR, sprintf("leaderboard-%s.json", season))
    if (!file.exists(lpath)) next
    lb <- jsonlite::fromJSON(lpath, simplifyVector = FALSE)
    if (length(lb$series) != length(h$series)) {
      message(sprintf("  !! %s: leaderboard has %d series, history %d - skipping",
                      season, length(lb$series), length(h$series)))
      next
    }
    lchanged <- 0
    for (i in seq_along(lb$series)) {
      if (!identical(as.integer(lb$series[[i]]$round), shape$round[i])) {
        lb$series[[i]]$round <- shape$round[i]; lchanged <- lchanged + 1
      }
    }
    if (lchanged > 0) {
      write_json_pretty(lb, lpath)
      touched <- touched + 1
      message(sprintf("  %s: %d leaderboard series relabelled", season, lchanged))
    }
  }
  message(sprintf("rounds: %d file(s) rewritten, %d label(s) corrected", touched, relabelled))
}

main <- function() {
  message("Rebuilding league averages from regular-season bakes ...")
  lgas <- rebuild_lga()
  # Before the VA pass, because a playoff line is scored against the blend of
  # this season's regular season and its own playoff field (spec §4.8), and the
  # playoff half is measured from the very rows about to be re-scored.
  message("Rebuilding playoff league averages from the playoff rows ...")
  po_lgas <- rebuild_playoff_lga()
  message("Recomputing baked leaderboard VA ...")
  recompute_leaderboards(lgas, po_lgas)
  message("Rebuilding team defensive context ...")
  rebuild_def_teams()
  message("Re-deriving bracket rounds ...")
  rebuild_rounds()
  message("Done.")
}

if (sys.nframe() == 0) main()
