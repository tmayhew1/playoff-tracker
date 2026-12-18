#!/usr/bin/env Rscript
# Bakes every playoff game's box score split by quarter (and overtime) ->
# app/data/periods-<season>.json, for the box score's quarter view. Ported
# from the old Shiny app's Date Lookup, which read the same tables.
#
#   Rscript scripts/R/fetch_period_boxes.R 2024-25
#   Rscript scripts/R/fetch_period_boxes.R 2024-25 --force   # refetch every game
#
# The games come from the season's history-<season>.json (fetch_historical.R
# must have run). Incremental: a game already in the file, or already found to
# have no quarter tables, is not fetched again unless --force. One request per
# game, through the shared throttle.
#
# basketball-reference only splits some box scores by quarter. A game whose
# page has no quarter tables is listed under `noPeriods` and gets no quarter
# view: absence is not zero.
#
# Output, per game: { "q1": [line, ...], "q2": [...], ..., "ot1": [...] }, each
# line a compact array in the order of the file's `cols` (the player's slug,
# or his name when the page links none, then team and the box counts). Kept
# compact because a season is ~85 games x 4-5 periods x ~18 lines; the app
# takes names from the full-game box. VA is not baked: the app prices each
# quarter's line itself against the game's own baseline.
#
# A quarter's lines need not sum exactly to the full game: basketball-reference
# occasionally credits a rebound to a different quarter than its game total
# shows (about 1 line in 300 in 2024-25), and a few seconds' stint can fall
# outside every quarter's rounded minutes.

.this <- normalizePath(sub("^--file=", "", grep("^--file=", commandArgs(FALSE), value = TRUE)[1]))
source(file.path(dirname(.this), "fetch_historical.R"))  # parse_team_table + scrape_common.R

PERIOD_RE <- "^box-([A-Z]{3})-(q[1-4]|ot[0-9]+)-basic$"
COLS <- c("id", "team", "mp", "pts", "drb", "orb", "ast", "stl", "blk", "tov",
          "fgm", "fga", "tpm", "tpa", "ftm", "fta")
compact_line <- function(p) {
  id <- if (!is.na(p$slug %||% NA)) p$slug else p$name
  c(list(id, to_nba(p$team), round(p$mp, 3)),
    lapply(COLS[-(1:3)], function(k) p[[k]]))
}

# One box page -> list(q1 = list(lines...), ...), or NULL with no quarter tables.
fetch_periods <- function(game_id) {
  url <- sprintf("https://www.basketball-reference.com/boxscores/%s.html", game_id)
  doc <- parse_html_uncommented(throttled_fetch(url))
  out <- list()
  for (t in xml2::xml_find_all(doc, "//table[starts-with(@id,'box-')]")) {
    m <- regmatches(xml2::xml_attr(t, "id"), regexec(PERIOD_RE, xml2::xml_attr(t, "id")))[[1]]
    if (length(m) < 3) next
    rec <- parse_team_table(t, m[2])
    lines <- lapply(rec$players, compact_line)
    out[[m[3]]] <- c(out[[m[3]]], lines)
  }
  if (!length(out)) return(NULL)
  # Plausibility: four quarters, and each quarter's lines carry both teams.
  if (!all(c("q1", "q2", "q3", "q4") %in% names(out))) {
    stop(sprintf("%s: quarter tables incomplete (%s)", game_id, paste(names(out), collapse = ",")))
  }
  keys <- c("q1", "q2", "q3", "q4", sort(grep("^ot", names(out), value = TRUE)))
  out[keys]
}

periods_main <- function(season, force = FALSE) {
  hist_path <- file.path(DATA_DIR, sprintf("history-%s.json", season))
  if (!file.exists(hist_path)) stop(sprintf("no %s - run fetch_historical.R %s first", basename(hist_path), season))
  hist <- jsonlite::fromJSON(hist_path, simplifyVector = FALSE)
  ids <- unlist(lapply(hist$series, function(s) vapply(s$games, function(g) g$gameId, character(1))))
  ids <- sort(unique(ids[grepl("^[0-9]{8}0[A-Z]{3}$", ids)]))

  out_path <- file.path(DATA_DIR, sprintf("periods-%s.json", season))
  prev <- if (file.exists(out_path) && !force) jsonlite::fromJSON(out_path, simplifyVector = FALSE) else NULL
  games <- prev$games %||% list()
  none <- unlist(prev$noPeriods %||% list())

  todo <- setdiff(ids, c(names(games), none))
  message(sprintf("Periods %s: %d games, %d to fetch", season, length(ids), length(todo)))
  # Nothing new: leave the file alone, so a daily run doesn't commit a fresh
  # timestamp for no change.
  if (!length(todo) && !is.null(prev)) return(invisible(NULL))
  failed <- 0
  for (i in seq_along(todo)) {
    id <- todo[i]
    res <- tryCatch(fetch_periods(id), error = function(e) {
      message(sprintf("  x %s - %s", id, conditionMessage(e))); failed <<- failed + 1; FALSE
    })
    if (isFALSE(res)) next
    if (is.null(res)) none <- c(none, id) else games[[id]] <- res
    if (i %% 10 == 0) message(sprintf("  %d/%d", i, length(todo)))
  }
  games <- games[order(names(games))]
  # Written unindented: the file is data for the box-score route, not for
  # reading, and indentation would triple it.
  js <- jsonlite::toJSON(list(season = season, cols = COLS, games = games,
                              noPeriods = as.list(sort(unique(none))),
                              source = "basketball-reference", fetchedAt = iso_now()),
                         auto_unbox = TRUE, null = "null", na = "null", digits = NA)
  writeLines(js, out_path, useBytes = TRUE)
  message(sprintf("Wrote %s (%d games split by quarter, %d without, %d failed)",
                  out_path, length(games), length(unique(none)), failed))
  if (failed > 0) quit(status = 1)
}

if (sys.nframe() == 0) {
  a <- commandArgs(trailingOnly = TRUE)
  s <- a[!grepl("^--", a)]
  if (length(s) != 1 || !grepl("^[0-9]{4}-[0-9]{2}$", s)) stop("Usage: Rscript fetch_period_boxes.R <YYYY-YY> [--force]")
  periods_main(s, force = "--force" %in% a)
}
