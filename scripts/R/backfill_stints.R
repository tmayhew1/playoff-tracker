#!/usr/bin/env Rscript
# One-off backfill: add `stints` (games per team) to the multi-team (2TM, 3TM,
# TOT) rows of regular-season files baked before the totals scraper kept them.
#
# The D Rating reads a traded player's season against the games-weighted line
# of the teams he actually played for (app/lib/defense-math.js::stintTeam,
# spec section 6.6). That needs each stint's games, which the totals page
# carries on the per-team rows under the aggregate one. Same shape as
# backfill_positions.R, for the same reason: a completed season is scraped once
# and left alone, so a new field on an old season never arrives on its own.
# One page per season, and only aggregate rows gain a line.
#
# Idempotent: seasons whose multi-team rows already carry `stints` are skipped
# unless STINTS_BACKFILL_FORCE=true.
#
# Usage:
#   Rscript scripts/R/backfill_stints.R              # every season on disk
#   Rscript scripts/R/backfill_stints.R 2020-21
#   STINTS_BACKFILL_FORCE=true Rscript scripts/R/backfill_stints.R 2020-21

source(file.path(dirname(sub("^--file=", "",
  grep("^--file=", commandArgs(FALSE), value = TRUE)[1])), "scrape_common.R"))
source(file.path(R_DIR, "fetch_historical.R"))

FORCE <- tolower(Sys.getenv("STINTS_BACKFILL_FORCE", "false")) %in% c("true", "1", "yes")
is_multi <- function(t) !is.null(t) && grepl("^(TOT|[0-9]TM)$", as.character(t))

seasons_on_disk <- function() {
  files <- list.files(DATA_DIR, pattern = "^regular-season-[0-9]{4}-[0-9]{2}\\.json$")
  sort(sub("^regular-season-(.*)\\.json$", "\\1", files))
}

merge_stints <- function(season) {
  path <- file.path(DATA_DIR, sprintf("regular-season-%s.json", season))
  doc <- jsonlite::fromJSON(path, simplifyVector = FALSE)
  players <- doc$players
  multi <- which(vapply(players, function(p) is_multi(p$team), logical(1)))
  if (length(multi) == 0) {
    message(sprintf("%s: no multi-team rows - skipping", season))
    return(invisible(FALSE))
  }
  have <- sum(vapply(players[multi], function(p) !is.null(p$stints), logical(1)))
  if (have == length(multi) && !FORCE) {
    message(sprintf("%s: already has stints (%d rows) - skipping", season, have))
    return(invisible(FALSE))
  }

  totals <- fetch_regular_season_totals(season_end_year(season))
  by_slug <- list(); by_name <- list()
  for (row in totals) {
    if (is.null(row$stints)) next
    if (!is.null(row$slug) && !is.na(row$slug)) by_slug[[row$slug]] <- row$stints
    by_name[[tolower(row$name)]] <- row$stints
  }

  hits <- 0
  for (i in multi) {
    p <- players[[i]]
    st <- NULL
    if (!is.null(p$slug)) st <- by_slug[[as.character(p$slug)]]
    if (is.null(st) && !is.null(p$name)) st <- by_name[[tolower(as.character(p$name))]]
    if (is.null(st)) next
    hits <- hits + 1
    p$stints <- NULL
    # After `team` (and `lastTeam` where present), matching a fresh bake's order.
    at <- max(match(c("team", "lastTeam"), names(p)), na.rm = TRUE)
    players[[i]] <- c(p[seq_len(at)], list(stints = st), p[-seq_len(at)])
  }
  if (hits == 0) {
    message(sprintf("%s: totals page carried no stints - leaving file alone", season))
    return(invisible(FALSE))
  }
  doc$players <- players
  write_json_pretty(doc, path)
  message(sprintf("%s: %d/%d multi-team rows matched -> %s",
                  season, hits, length(multi), basename(path)))
  invisible(TRUE)
}

main <- function(args) {
  seasons <- if (length(args)) args else seasons_on_disk()
  bad <- seasons[!grepl("^[0-9]{4}-[0-9]{2}$", seasons)]
  if (length(bad)) stop(sprintf("bad season argument(s): %s", paste(bad, collapse = ", ")))
  message(sprintf("Backfilling stints for %d season(s)...", length(seasons)))
  written <- 0; failed <- character(0)
  for (s in seasons) {
    ok <- tryCatch(merge_stints(s), error = function(e) {
      message(sprintf("%s: FAILED - %s", s, conditionMessage(e)))
      failed <<- c(failed, s)
      FALSE
    })
    if (isTRUE(ok)) written <- written + 1
  }
  message(sprintf("\nDone: %d file(s) updated, %d failed.", written, length(failed)))
  if (length(failed)) {
    message(sprintf("Re-run for: %s", paste(failed, collapse = " ")))
    quit(status = 1)
  }
}

if (sys.nframe() == 0) {
  args <- commandArgs(trailingOnly = TRUE)
  main(args[!grepl("^--", args)])
}
