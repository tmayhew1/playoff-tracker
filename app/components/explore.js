"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { LiveGameBanner } from "./boxscore";
import { SeriesAverages } from "./history";
import { PlayoffLeaderboard } from "./leaderboard";
import { normalizeName, teamColor, teamInk, withAlpha } from "../lib/format";
import { useSeasonLga } from "../lib/va-mode";
import { buildScoped } from "../lib/fetch-cache";
import { averagesStartOpen, dayLabel, groupByDay, groupByMonth, monthProgress, playoffsBegun, seasonMonths, seasonOf } from "../lib/regular-season-games";
import dynamic from "next/dynamic";
import { useShareReport } from "../lib/share-state";
import { LookAheadNavProvider } from "../lib/award-nav";
import { LastNight } from "./last-night";
import { GameCard } from "./live-view";
import { MonthAverages } from "./month-averages";
import { bakedBox, loadBoxes, seasonGames } from "../lib/baked-games";
import { warmSeason } from "../lib/month-tables";
import { useSeasonContext } from "../lib/use-season-context";
import { scrollBehavior } from "../lib/motion";
import { prefetchAwardOdds } from "./award-boxes";

// By Season is the default mode; By Player's code loads when it's first
// opened (see app/page.js for the same treatment of the other tabs).
const PlayerExplorer = dynamic(
  () => import("./player-explorer").then((m) => m.PlayerExplorer),
  { loading: () => <div className="py-10 text-center text-[11px] uppercase tracking-widest text-stone-400">Loading…</div> },
);
// The projected season — its own season-picker entry, beside the season it
// projects, rendering its own view instead of the leaderboard. Loaded on
// first pick.
const LookAhead = dynamic(
  () => import("./look-ahead").then((m) => m.LookAhead),
  { loading: () => <div className="py-10 text-center text-[11px] uppercase tracking-widest text-stone-400">Loading…</div> },
);
// Kept in step with LOOK_AHEAD_SEASON in ./look-ahead (not imported from it,
// so the picker doesn't pull that chunk into the page bundle). The picker
// holds the projection under its own value, LOOK_AHEAD, so the season itself
// — games, box scores, its leaderboard — is the entry beside it.
const LOOK_AHEAD_SEASON = "2026-27";
const LOOK_AHEAD = "look-ahead";
// The season under way: Explore opens on it, its games listed before its
// leaderboard (the latest night is the news; a finished season's board is
// its summary), and until April it has no playoffs to show.
const CURRENT_SEASON = seasonOf();


export const ROUND_LABELS = { r1: "First Round", r2: "Conference Semifinals", r3: "Conference Finals", r4: "Finals" };


// The teams of a series, as one key that doesn't care who was home.
const pairKey = (a, b) => [a, b].sort().join("-");

// `jump` ({ game, name, token }, a series or game label tapped on the playoff
// board's breakdown) brings this series to the top of the screen, or, with a
// game number, opens that game's box and brings it up instead. With a name,
// that player's card opens too: in the game's box, or in Series Averages.
export function ExploreSeriesRow({ s, lga, season, jump = null }) {
  const rootRef = useRef(null);
  useEffect(() => {
    // A named player's jump is scrolled by Series Averages, to his card.
    if (!jump || jump.game || jump.name) return;
    rootRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [jump]);
  const teamCell = (code, isWinner) => {
    const c = teamColor(code);
    const style = isWinner
      ? { backgroundColor: withAlpha(c, 0.14), borderColor: c }
      : { backgroundColor: "#ffffff", borderColor: withAlpha(c, 0.35) };
    return (
      <div
        style={style}
        className={`flex-1 px-2 py-1.5 border ${isWinner ? "border-2" : ""}`}
      >
        <div className="flex items-center gap-1.5">
          <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c }} />
          <span className="text-sm font-semibold" style={{ color: isWinner ? c : "#1c1917" }}>{code}</span>
          {isWinner && <span className="ml-auto text-[10px]" style={{ color: c }}>✓</span>}
        </div>
      </div>
    );
  };
  return (
    <div ref={rootRef} className="mb-3 p-2 bg-stone-50 border border-stone-200 rounded scroll-mt-3">
      <div className="flex gap-1.5 items-stretch">
        {teamCell(s.teams[0], s.winner === s.teams[0])}
        <div className="flex items-center justify-center px-1 text-[10px] font-bold text-stone-400 tracking-widest">VS</div>
        {teamCell(s.teams[1], s.winner === s.teams[1])}
      </div>
      {s.games.length > 0 ? (
        <>
          <SeriesAverages games={s.games} teamsMap={{}} lga={lga} boxSrc="espn" useTeamColor season={season}
            focus={jump && !jump.game && jump.name ? jump : null} />
          {s.games.map((g, i) => {
            const liveGame = {
              gameId: g.gameId,
              gameCode: g.gameCode,
              gameStatus: 3,
              gameStatusText: "Final",
              gameDateTimeUTC: g.gameDateTimeUTC,
              home: { tri: g.home.tri, score: g.home.score },
              away: { tri: g.away.tri, score: g.away.score },
            };
            return (
              <LiveGameBanner
                key={g.gameId || i}
                liveGame={liveGame}
                gameLabel={`Game ${i + 1}`}
                lga={lga}
                teams={{}}
                useTeamColor
                openToken={jump?.game === i + 1 ? jump.token : null}
                openPlayer={jump?.game === i + 1 ? jump.name : null}
              />
            );
          })}
        </>
      ) : (
        <div className="mt-1 text-[10px] text-stone-400 italic text-center py-1">No games</div>
      )}
    </div>
  );
}


export function ExploreRoundSection({ roundKey, series, lga, season, jump = null }) {
  const [open, setOpen] = useState(false);
  // A jump to one of this round's series opens the round first.
  const jumpIdx = jump ? series.findIndex((s) => pairKey(s.teams[0], s.teams[1]) === jump.pair) : -1;
  useEffect(() => {
    if (jumpIdx >= 0) setOpen(true);
  }, [jump, jumpIdx]);
  if (series.length === 0) return null;
  return (
    <div className="mb-3">
      {/* The heading holds the button, not the other way round: a heading
          inside a <button> is invalid, and assistive tech drops it. */}
      <h2 className="mb-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="w-full flex items-baseline justify-between pb-1.5 border-b-2 border-stone-900 text-left"
        >
          <span className="headline text-stone-900 flex items-center gap-2">
            <span className="text-stone-400 text-[10px]" aria-hidden>{open ? "▾" : "▸"}</span>
            {ROUND_LABELS[roundKey] || roundKey}
          </span>
          <span className="text-[10px] uppercase tracking-wider text-stone-400">{series.length} series</span>
        </button>
      </h2>
      {open && series.map((s, i) => (
        <ExploreSeriesRow key={i} s={s} lga={lga} season={season} jump={i === jumpIdx ? jump : null} />
      ))}
    </div>
  );
}


// The regular season's counterpart to the rounds: one collapsible section per
// month, its league-wide averages first, then a card per day holding that
// day's games, newest first. Each game is the Live tab's scoreboard card (the
// winner's side filled in, tap a side for that team's box) over its top five.
// A team picked in the averages' header, by tapping a team in the averages,
// or by tapping a side of a scoreboard narrows both the averages and the days
// to that team's games.
//
// `focus` ({ date, team, name }, About Last Night's tap)
// opens the month on that team's game that day, its card narrowed to the
// team and the player's line opened (GameCard's own focus). A `recent` focus
// (a category card's "Recent games") also opens the player's row in the
// month's averages, on his last ten games, and that row is where the screen
// stops: the game's line opens in place, without scrolling to it. The jump is
// let go once both have taken it.
// Tapping the selected game's label in an open averages row's breakdown opens
// that game the same way: here when it's this month's, otherwise through
// `onOpenElsewhere` (RegularSeasonMonths finds its month).
//
// `pager` ({ prev, next, onStep, open, onOpenChange }) shows one month of the
// season under way at a time: ‹ › step to the month before or after (as About
// Last Night steps nights), and the open state is the pager's, so stepping
// keeps the month open or shut as it was. Its `avgOpen` / `onAvgOpenChange` do
// the same for the month's averages. `filter` ({ team, onTeam }) hands
// the team filter to the parent, so it too holds as the month changes.
export function ExploreMonthSection({ month, allMonths, lga, season, focus: outerFocus = null, onFocusHandled: outerHandled = null, onOpenElsewhere = null, pager = null, filter = null }) {
  // A game opened from the month's own averages (a breakdown's selected game)
  // takes the same path as an outside focus: that team's card, his line open.
  const [ownFocus, setOwnFocus] = useState(null);
  const focus = ownFocus || outerFocus;
  const onFocusHandled = useCallback(() => {
    if (ownFocus) setOwnFocus(null);
    else outerHandled?.();
  }, [ownFocus, outerHandled]);
  const [ownOpen, setOwnOpen] = useState(!!focus);
  const open = pager ? pager.open : ownOpen;
  const setOpen = pager ? pager.onOpenChange : setOwnOpen;
  // The averages table: as the reader left it, otherwise open once the month
  // is past its middle.
  const [ownAvgOpen, setOwnAvgOpen] = useState(null);
  const avgOpen = (pager ? pager.avgOpen : ownAvgOpen) ?? averagesStartOpen(month.key);
  const setAvgOpen = pager ? pager.onAvgOpenChange : setOwnAvgOpen;
  // Once seen open it stays open, so stepping on to a month still in its
  // first half doesn't shut it.
  useEffect(() => { if (open && avgOpen) setAvgOpen(true); }, [open, avgOpen, setAvgOpen]);
  // A shared team filter (`filter`: { team, onTeam }) outlives the section:
  // it holds as the pager steps and matches the season's leaderboard.
  const [ownTeam, setOwnTeam] = useState(null);
  const team = filter ? filter.team : ownTeam;
  const setTeam = filter ? filter.onTeam : setOwnTeam;
  useEffect(() => {
    if (!focus) return;
    setOpen(true);
    setTeam(focus.team);
  }, [focus, setOpen, setTeam]);
  const focusGameId = useMemo(() => (focus
    ? month.games.find((g) => g.date === focus.date && (g.home?.tri === focus.team || g.away?.tri === focus.team))?.gameId || null
    : null), [focus, month]);
  useEffect(() => {
    if (focus && !focusGameId) onFocusHandled?.();
  }, [focus, focusGameId, onFocusHandled]);
  const cardFocus = useMemo(() => (focus ? { team: focus.team, name: focus.name, scroll: !focus.recent } : null), [focus]);
  // A recent focus goes to two places — the averages row and the game's
  // line — so it is handed back only once both have handled it.
  // Reset as the focus arrives (in render, not an effect: a child whose data
  // is already in can hand it back in the same commit, before ours run).
  const pending = useRef({ focus: null, left: null });
  if (pending.current.focus !== focus) pending.current = { focus, left: focus?.recent ? new Set(["avg", "card"]) : null };
  const handledBy = useCallback((who) => () => {
    const { left } = pending.current;
    if (!left) { onFocusHandled?.(); return; }
    left.delete(who);
    if (!left.size) onFocusHandled?.();
  }, [onFocusHandled]);
  const avgHandled = useMemo(() => handledBy("avg"), [handledBy]);
  const cardHandled = useMemo(() => handledBy("card"), [handledBy]);
  const teams = useMemo(() => [...new Set((filter ? allMonths : [month]).flatMap((m) => m.games).flatMap((g) => [g.home?.tri, g.away?.tri]).filter(Boolean))].sort(), [filter, allMonths, month]);
  const days = useMemo(() => (open
    ? groupByDay(month.games).reverse()
        .map((d) => ({ ...d, games: d.games.filter((g) => !team || g.home?.tri === team || g.away?.tri === team).reverse() }))
        .filter((d) => d.games.length)
    : []), [open, month, team]);
  const teamGames = team ? days.reduce((n, d) => n + d.games.length, 0) : month.games.length;
  const context = useSeasonContext({ enabled: open, season, allMonths, through: month.key, lga });
  // The team filter sits in the month's header, styled to it: a tinted chip
  // when set (tap to clear), otherwise a bare small-caps picker.
  const teamControl = open && teams.length > 1 && (team ? (
    <button
      type="button"
      onClick={() => setTeam(null)}
      style={{ backgroundColor: withAlpha(teamColor(team), 0.14), color: teamInk(team), borderColor: withAlpha(teamColor(team), 0.4) }}
      className="shrink-0 self-center text-[10px] font-bold uppercase tracking-wider leading-none px-1.5 py-0.5 border inline-flex items-center gap-1"
      aria-label="Clear the team filter"
    >
      {team} <span className="opacity-60" aria-hidden>×</span>
    </button>
  ) : (
    <span className="relative shrink-0 inline-flex items-center">
      <select
        value=""
        onChange={(e) => setTeam(e.target.value || null)}
        className="appearance-none bg-transparent border-0 rounded-none p-0 pr-2.5 text-[10px] font-normal uppercase tracking-wider text-stone-500 cursor-pointer"
        aria-label="Filter the month by team"
      >
        <option value="">All teams</option>
        {teams.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
      <span className="pointer-events-none absolute right-0 text-[8px] text-stone-400" aria-hidden>▾</span>
    </span>
  ));
  const toggle = () => setOpen(!open);
  return (
    <div className="mb-3">
      {/* The heading holds the buttons, not the other way round: a heading
          inside a <button> is invalid, and assistive tech drops it. */}
      <h2 className="relative mb-2 flex items-center border-b-2 border-stone-300">
        {/* The rule under the month is as long as the share of its games
            played: all the way across once the month is done. */}
        <span className="absolute left-0 -bottom-0.5 h-0.5 bg-stone-900" style={{ width: `${monthProgress(month) * 100}%` }} aria-hidden />
        <div className="flex-1 min-w-0 flex items-baseline gap-3 pb-1.5">
          <button
            type="button"
            aria-expanded={open}
            onClick={toggle}
            className="shrink-0 text-left headline text-stone-900 flex items-center gap-2"
          >
            <span className="text-stone-400 text-[10px]" aria-hidden>{open ? "▾" : "▸"}</span>
            {month.label} {month.key.slice(0, 4)}
            <span className="sr-only">, {open ? teamGames : month.games.length} games{monthProgress(month) < 1 ? `, ${Math.round(monthProgress(month) * 100)}% of the month played` : ""}</span>
          </button>
          {teamControl}
          {/* The rest of the bar opens and shuts the month too, as it did
              when the whole bar was one button. */}
          <button type="button" onClick={toggle} tabIndex={-1} aria-hidden
            className="flex-1 min-w-0 text-right text-[10px] uppercase tracking-wider text-stone-400 whitespace-nowrap">
            {open ? teamGames : month.games.length} games
          </button>
        </div>
        {pager && (
          <>
            <button type="button" onClick={() => pager.onStep(pager.prev)} disabled={!pager.prev} aria-label="Earlier month"
              className="-mt-1 pb-1.5 pt-0.5 pl-3 pr-2 text-sm leading-none text-stone-500 disabled:text-stone-200">‹</button>
            <button type="button" onClick={() => pager.onStep(pager.next)} disabled={!pager.next} aria-label="Later month"
              className="-mt-1 pb-1.5 pt-0.5 pl-2 pr-0.5 text-sm leading-none text-stone-500 disabled:text-stone-200">›</button>
          </>
        )}
      </h2>
      {open && <MonthAverages open={avgOpen} onOpenChange={setAvgOpen} month={month} allMonths={allMonths} lga={lga} season={season} team={team} onTeam={setTeam}
        focusName={focus?.recent && focusGameId ? focus.name : null} focusCat={focus?.recent ? focus.cat || null : null} onFocusHandled={avgHandled}
        onOpenGame={(f) => (f.date?.startsWith(month.key) ? setOwnFocus({ ...f }) : onOpenElsewhere?.(f))} />}
      {open && days.map((d) => (
        <div key={d.date} className="mb-3 p-2 bg-stone-50 border border-stone-200 rounded">
          <div className="flex items-baseline justify-between px-0.5">
            <span className="text-xs font-semibold text-stone-900">{dayLabel(d.date)}</span>
            <span className="text-[10px] uppercase tracking-wider text-stone-400">{d.games.length} game{d.games.length === 1 ? "" : "s"}</span>
          </div>
          <div className="mt-1.5">
            {d.games.map((g) => (
              <GameCard
                key={g.gameId}
                g={{
                  gameId: g.gameId,
                  kind: "regular",
                  gameStatus: 3,
                  gameStatusText: "Final",
                  gameDateTimeUTC: g.gameDateTimeUTC,
                  boxSrc: "espn",
                  home: g.home,
                  away: g.away,
                }}
                lga={lga}
                boxLoader={() => bakedBox(season, g)}
                onTeamPick={setTeam}
                focus={g.gameId === focusGameId ? cardFocus : null}
                onFocusHandled={cardHandled}
                keepInView
                context={(tri) => context(tri, g.date)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}


// The date of `name`'s latest game for `team` among `months` (the season's
// finals, by month): the team's games newest first, a few at a time, until a
// box score has him on the floor. A player out for weeks (a run of DNPs, an
// injury) is found however far back his last game sits: the search keeps
// stepping back through the season. Box scores are cached
// (lib/baked-games.js), so the month opened next reads the same ones. Null
// when the team has no games; the team's latest when none of its games has
// him in it.
const RECENT_LOOK = 15;
async function latestGameDate(season, months, { team, name }) {
  const games = months.flatMap((m) => m.games)
    .filter((g) => g.home?.tri === team || g.away?.tri === team)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.gameDateTimeUTC || "").localeCompare(a.gameDateTimeUTC || ""));
  if (!games.length) return null;
  if (!name) return games[0].date;
  const key = normalizeName(name);
  for (let i = 0; i < games.length; i += RECENT_LOOK) {
    const boxes = await loadBoxes(season, games.slice(i, i + RECENT_LOOK), () => {}, () => false).catch(() => []);
    const hit = boxes.find((b) => [b.home, b.away].some((side) => side?.tri === team
      && side.players?.some((p) => p.mp > 0 && p.name && normalizeName(p.name) === key)));
    if (hit) return hit.date;
  }
  return games[0].date;
}


// Every regular-season game of `season`, by month. A baked season
// (lib/baked-games.js) opens from its static index; months the bake hasn't
// reached — the season in progress, or a season not baked — are asked of
// /api/regular-season/games one calendar month per request, side by side.
// Everything is merged and regrouped here (a game is filed under its own
// Eastern date, whichever source found it). `lga` is the regular-season
// baseline these box scores are priced against. `grouped` folds the months
// under one Reg Season section, for Combined, where the rounds follow them.
//
// `focus` ({ season, date, team, name }) opens the month holding that date on
// the team's game there (ExploreMonthSection); with no such game loaded it is
// dropped. Without a `date` it opens the player's latest game for the team
// (a category card's "Recent games"), worked out once the months are in.
//
// `paged` (the season under way, above its board) shows one month at a time,
// the latest first, with arrows to step through the rest; a focus turns to
// its month.
//
// `team`/`onTeam` share one team filter across every month and the season's
// leaderboard; without them a paged list keeps one of its own across months.
export function RegularSeasonMonths({ season, lga, grouped = false, paged = false, focus: outerFocus = null, onFocusHandled: outerHandled = null, team = null, onTeam = null }) {
  // A game opened from one month's averages but played in another (a
  // breakdown read on another month, or on his last ten): routed to its
  // month like an outside focus.
  const [ownFocus, setOwnFocus] = useState(null);
  const focus = ownFocus || outerFocus;
  const onFocusHandled = useCallback(() => {
    if (ownFocus) setOwnFocus(null);
    else outerHandled?.();
  }, [ownFocus, outerHandled]);
  const openElsewhere = useCallback((f) => setOwnFocus({ ...f, season }), [season]);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    seasonGames(season, seasonMonths(season))
      .then(({ games, totals, errors }) => {
        if (cancelled) return;
        if (!games.length && errors.length) setError(errors[0]);
        else setData({ season, months: groupByMonth(games).map((m) => ({ ...m, total: totals[m.key] ?? null })), partial: errors.length > 0 });
      });
    return () => { cancelled = true; };
  }, [season]);

  // With the months listed, load and score a baked season's box scores while
  // the page is idle, so a month's averages and a player's chart open at once.
  useEffect(() => (data?.months?.length ? warmSeason(season, data.months, lga) : undefined), [data, season, lga]);
  const [open, setOpen] = useState(!!focus);
  // The months on hand are this season's (a season change clears them a
  // render late), so a focus isn't dropped against the last season's list.
  const ready = data?.season === season;
  // A dateless focus, given the date of the player's latest game. Kept beside
  // the focus it answers, so a newer focus never reads an older answer.
  const [dated, setDated] = useState(null);
  useEffect(() => {
    if (!focus || focus.date || focus.season !== season || !ready) return;
    let cancelled = false;
    latestGameDate(season, data.months, focus).then((date) => {
      if (cancelled) return;
      if (date) setDated({ from: focus, focus: { ...focus, date } });
      else onFocusHandled?.();
    });
    return () => { cancelled = true; };
  }, [focus, season, ready, data, onFocusHandled]);
  const target = focus?.date ? focus : dated?.from === focus ? dated.focus : null;
  const focusMonth = target?.season === season && ready ? data.months.find((m) => m.key === target.date.slice(0, 7)) : null;
  useEffect(() => { if (focus) setOpen(true); }, [focus]);
  useEffect(() => {
    if (!focus) return;
    if (focus.season !== season || (ready && target && !focusMonth) || error) onFocusHandled?.();
  }, [focus, target, season, ready, focusMonth, error, onFocusHandled]);

  // Paged: the month showing (null = the latest), and whether it is open,
  // carried from month to month as the arrows step.
  const [pageKey, setPageKey] = useState(null);
  const [pageOpen, setPageOpen] = useState(false);
  // The averages table, carried the same way; null until it has been open or
  // been tapped, and the month's own date decides.
  const [pageAvgOpen, setPageAvgOpen] = useState(null);
  const [pageTeam, setPageTeam] = useState(null);
  useEffect(() => { setPageKey(null); setPageOpen(false); setPageAvgOpen(null); setPageTeam(null); }, [season]);
  useEffect(() => { if (focusMonth) setPageKey(focusMonth.key); }, [focusMonth]);
  const onPageOpen = useCallback((o) => setPageOpen(o), []);

  if (error) return <div className="text-[10px] text-red-600 py-4 text-center px-2 break-words">Couldn’t load regular-season games — {error}</div>;
  if (!data) return <div className="text-[10px] text-stone-500 italic py-4 text-center">Loading {season} regular season…</div>;
  if (!data.months.length) return <div className="text-[10px] text-stone-400 italic py-4 text-center">No regular-season games found for {season}</div>;
  // data.months runs oldest first.
  let shown = [...data.months].reverse();
  let pager = null;
  if (paged) {
    const at = Math.max(0, pageKey && ready ? data.months.findIndex((m) => m.key === pageKey) : data.months.length - 1);
    const pick = focusMonth || data.months[at];
    const i = data.months.indexOf(pick);
    shown = [pick];
    pager = {
      prev: data.months[i - 1]?.key || null,
      next: data.months[i + 1]?.key || null,
      onStep: setPageKey,
      open: pageOpen,
      onOpenChange: onPageOpen,
      avgOpen: pageAvgOpen,
      onAvgOpenChange: setPageAvgOpen,
    };
  }
  const filter = onTeam ? { team, onTeam } : paged ? { team: pageTeam, onTeam: setPageTeam } : null;
  const months = (
    <>
      {shown.map((m) => <ExploreMonthSection key={m.key} month={m} allMonths={data.months} lga={lga} season={season}
        focus={m === focusMonth ? target : null} onFocusHandled={onFocusHandled} onOpenElsewhere={openElsewhere} pager={pager} filter={filter} />)}
      {data.partial && (
        <div className="text-[10px] text-stone-400 italic pb-3 text-center">Some days didn’t load — try again later</div>
      )}
    </>
  );
  if (!grouped) return months;
  // Same header as a month or a round; the months open inside it, set in a step.
  return (
    <div className="mb-3">
      {/* The heading holds the button, not the other way round: a heading
          inside a <button> is invalid, and assistive tech drops it. */}
      <h2 className="mb-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="w-full flex items-baseline justify-between pb-1.5 border-b-2 border-stone-900 text-left"
        >
          <span className="headline text-stone-900 flex items-center gap-2">
            <span className="text-stone-400 text-[10px]" aria-hidden>{open ? "▾" : "▸"}</span>
            Regular Season
          </span>
          <span className="text-[10px] uppercase tracking-wider text-stone-400">{data.months.reduce((n, m) => n + m.games.length, 0)} games</span>
        </button>
      </h2>
      {open && <div className="pl-3">{months}</div>}
    </div>
  );
}


// Seasons available in the picker. ESPN's NBA scoreboard reliably covers
// 1999-00 onward; earlier seasons return empty/erroring responses.
export function exploreSeasonList() {
  // Synchronous fallback used until /api/seasons resolves. Covers the same
  // ESPN-supported range the route emits (1999-00 onward, newest first).
  const seasons = [];
  for (let y = Number(CURRENT_SEASON.slice(0, 4)); y >= 1999; y--) {
    const end = String((y + 1) % 100).padStart(2, "0");
    seasons.push(`${y}-${end}`);
  }
  return seasons;
}


// `jump` is an arrival from another tab — the Legacy season drop-down asking
// for this board, on a given season, scoped to the half it was read from and
// filtered to that player's team. Same shape the in-tab "Go →" navigations
// already use, plus the scope, since a Legacy season has two halves and the
// caller knows which one was tapped.
//
// `initial` is an opening link's Explore state (lib/share-params.js), read
// once on mount: the view, scope and season it names, and the player — and
// the comparison — to open, handed to the leaderboard / By Player as the
// same pending navigation their own in-page jumps use.
export function ExploreView({ jump = null, onJumpHandled = null, playerJump = null, onPlayerJumpHandled = null, gameJump = null, onGameJumpHandled = null, initial = null, onInitHandled = null, liveNight = null, onOpenInLive = null }) {
  // Season list is fetched from /api/seasons so newly-baked old seasons
  // (filled in by the daily-backfill workflow) show up automatically on
  // next deploy. exploreSeasonList() is the synchronous fallback used
  // until the fetch resolves so the picker isn't empty on first paint.
  const FALLBACK = useMemo(() => exploreSeasonList(), []);
  const [linked] = useState(initial);
  const [seasons, setSeasons] = useState(() => {
    const base = [LOOK_AHEAD, ...FALLBACK];
    return linked?.season && !base.includes(linked.season)
      ? [...base, linked.season].sort((a, b) => b.localeCompare(a)) : base;
  });
  const [season, setSeason] = useState(linked?.season || FALLBACK[0]);
  // Player cards wait for their award row before drawing (award-boxes.js);
  // loading the odds once the page is idle means that wait is usually over
  // before the first card is opened.
  useEffect(() => {
    const start = () => prefetchAwardOdds(season);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 4000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const t = setTimeout(start, 1500);
    return () => clearTimeout(t);
  }, [season]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [mode, setMode] = useState(linked?.view === "player" ? "player" : "season"); // "season" | "player"
  // A 2026-27 card's award box (award-boxes.js) opens that board in the Look
  // Ahead, the player open on it; the target waits here until it's up.
  const [laTarget, setLaTarget] = useState(null);
  const openLookAhead = useCallback((target) => {
    setLaTarget(target);
    setMode("season");
    setSeason(LOOK_AHEAD);
  }, []);
  const clearLaTarget = useCallback(() => setLaTarget(null), []);
  // Which games count: regular season, playoffs, or both summed. Applies to
  // both By Season and By Player.
  // A season in progress before April opens on its regular season, the only
  // games it has; a link names its own.
  const [scope, setScope] = useState(() => { // "regular" | "playoffs" | "combined"
    if (linked && (linked.scope !== "combined" || linked.season || linked.view === "player")) return linked.scope;
    return playoffsBegun(CURRENT_SEASON) ? "combined" : "regular";
  });
  // A pending navigation into By Season, applied by the leaderboard once that
  // season's rows have loaded. Two shapes:
  //   { season, team, name, slug } — a player-season, from a compare panel's
  //     compared-player chip or a By Player team card: filter to their team
  //     and expand their row.
  //   { season, team }             — a team-season with no player attached:
  //     just filter the board to that team.
  // A player-season target may also carry `compare: { season, name, slug }` —
  // the compare panel's career-year gate asking the row it opens to land
  // already comparing against that player-season.
  const linkedCompare = linked?.vs ? { slug: linked.vs.slug, season: linked.vs.season, name: null } : null;
  const [seasonNav, setSeasonNav] = useState(() => (linked?.view !== "player" && linked?.p && linked?.season
    ? { season: linked.season, team: null, name: null, slug: linked.p, compare: linkedCompare } : null));
  // Called by a By Season compare panel (via context.onNavigateToPlayer) when
  // the user taps the compared player's chip: switch the leaderboard to that
  // player's season and hand the target down for the leaderboard to open.
  const navigateSeasonToPlayer = useCallback((target) => {
    if (!target) return;
    setMode("season");
    setSeason(target.season);
    setSeasonNav(target);
  }, []);
  // Called from By Player when the user arms the Team header and taps a team
  // card: cross over to By Season for that card's season, filtered to that
  // team, with the player whose career we were reading opened in place. The
  // scope (regular / playoffs / combined) is whatever By Player was already
  // showing — it's the same selector for both modes, so it just rides along
  // untouched. The player rides along the same way the compare-chip
  // navigation carries one, so the leaderboard has a single nav shape to
  // apply; a target without one still just filters to the team.
  const navigateSeasonToTeam = useCallback((target) => {
    if (!target?.season || !target?.team) return;
    setMode("season");
    setSeason(target.season);
    setSeasonNav({ season: target.season, team: target.team, name: target.name || null, slug: target.slug || null });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, []);
  const clearSeasonNav = useCallback(() => setSeasonNav(null), []);

  // Apply an arrival from another tab. The season may predate the picker's
  // live fallback range (Legacy reaches back to 1980-81), so it is added to
  // the list rather than left as a value with no option behind it — the
  // /api/seasons fetch will supply it too, just not necessarily first.
  useEffect(() => {
    if (!jump?.season) return;
    setMode("season");
    setScope(jump.scope === "regular" ? "regular" : "playoffs");
    setSeasons((prev) => (prev.includes(jump.season)
      ? prev : [...prev, jump.season].sort((a, b) => b.localeCompare(a))));
    setSeason(jump.season);
    setSeasonNav({
      season: jump.season,
      team: jump.team || null,
      name: jump.name || null,
      slug: jump.slug || null,
    });
    onJumpHandled?.();
  }, [jump, onJumpHandled]);

  // The mirror image of navigateSeasonToTeam: a pending navigation into By
  // Player — { name, slug, season } — applied by the player explorer once its
  // index for the current scope has loaded.
  const [playerNav, setPlayerNav] = useState(() => (linked?.view === "player" && linked?.p
    ? {
      slug: linked.p, name: null, season: linked.ps || null, compare: linked.ps ? linkedCompare : null,
      // A pooled run, and the run it was measured against — a run-vs-run link.
      seasons: !linked.ps && linked.run ? linked.run : null,
      runCompare: !linked.ps && linked.run && linked.vs
        ? { slug: linked.vs.slug, seasons: linked.vs.seasons || [linked.vs.season] } : null,
    } : null));
  // Taken: let the tracker drop it, so a later return to Explore starts fresh.
  useEffect(() => { if (linked) onInitHandled?.(); }, [linked, onInitHandled]);
  // Called from By Season when the user arms the Player header and taps a name:
  // cross over to By Player for that player, with the leaderboard's season
  // already drilled in. Scope rides along untouched (same selector both modes).
  const navigatePlayerToSeason = useCallback((target) => {
    if (!target?.name && !target?.slug) return;
    setMode("player");
    setPlayerNav(target);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, []);
  // The same crossing for a RUN — a By Season compare panel's chip pointing at
  // a side that pools several seasons (a compared run, or a selection made in
  // the panel's career chart). There is no single season for the leaderboard to
  // land on, and a run's home is the By Player table with those seasons ticked,
  // so this always crosses over. `seasons` rides along in the same pending
  // target the season crossing uses.
  const navigatePlayerToRun = useCallback((target) => {
    if (!target?.seasons?.length || (!target.name && !target.slug)) return;
    setMode("player");
    setPlayerNav({ name: target.name || null, slug: target.slug || null, season: null, seasons: target.seasons });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, []);
  const clearPlayerNav = useCallback(() => setPlayerNav(null), []);
  // About Last Night's tap on a regular-season line: By Season on the night's
  // season, regular-season games showing, the night's month opened on the
  // player's game with his line expanded (RegularSeasonMonths).
  const [gameNav, setGameNav] = useState(null);
  const navigateToGame = useCallback((target) => {
    if (!target?.season || !target?.team) return;
    setMode("season");
    setSeasons((prev) => (prev.includes(target.season)
      ? prev : [...prev, target.season].sort((a, b) => b.localeCompare(a))));
    setSeason(target.season);
    // Combined folds the months under Reg Season once the playoffs are on,
    // and Playoffs has none: the regular season lists them on their own.
    setScope((sc) => (sc === "regular" || (sc === "combined" && !playoffsBegun(target.season)) ? sc : "regular"));
    setGameNav(target);
  }, []);
  const clearGameNav = useCallback(() => setGameNav(null), []);
  // The same from anywhere on the page (lib/games-nav.js): a category card's
  // "Recent games", which names no date — the months find his latest game.
  useEffect(() => {
    if (!gameJump) return;
    navigateToGame(gameJump);
    onGameJumpHandled?.();
  }, [gameJump, onGameJumpHandled, navigateToGame]);
  // The same crossing from anywhere on the page (lib/player-nav.js) — a box
  // score on the Live tab, a category card's rankings. It may name the scope
  // the tap was reading, so the season it opens is there to open.
  useEffect(() => {
    if (!playerJump) return;
    if (["regular", "playoffs", "combined"].includes(playerJump.scope)) setScope(playerJump.scope);
    navigatePlayerToSeason({ name: playerJump.name || null, slug: playerJump.slug || null, season: playerJump.season || null });
    onPlayerJumpHandled?.();
  }, [playerJump, onPlayerJumpHandled, navigatePlayerToSeason]);

  useEffect(() => {
    let cancelled = false;
    fetch(buildScoped("/api/seasons"))
      .then((r) => r.ok ? r.json() : null)
      .then((d) => {
        if (cancelled || !d?.seasons?.length) return;
        setSeasons([LOOK_AHEAD, ...d.seasons.filter((s) => s !== LOOK_AHEAD)]);
        // Switch the default to the newest entry the route reports, but
        // only if the user hasn't already navigated somewhere else.
        // A linked season is a choice too.
        setSeason((cur) => (cur === FALLBACK[0] && !linked?.season ? d.seasons[0] : cur));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [FALLBACK, linked]);

  useEffect(() => {
    // The playoff series show under the Playoffs and Combined scopes; the
    // regular season's months load on their own (RegularSeasonMonths).
    if (mode !== "season" || scope === "regular" || season === LOOK_AHEAD || !playoffsBegun(season)) return;
    let cancelled = false;
    setData(null);
    setError(null);
    setLoading(true);
    fetch(buildScoped(`/api/history?season=${season}`))
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
        return d;
      })
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => !cancelled && setError(e.message || "Load failed"))
      .finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [season, mode, scope]);

  // Whichever baseline the USG-ADJ switch is on (lib/va-mode.js). Two of them,
  // because this view holds both sides of the season: `lga` is the regular
  // season, which PlayoffLeaderboard needs for its rs/combined scopes (and from
  // which it derives its own playoff baseline), while the series box scores
  // below are playoff games and take the blended playoff baseline (spec §4.8).
  const lgaSeason = season === LOOK_AHEAD ? LOOK_AHEAD_SEASON : season;
  const lga = useSeasonLga(lgaSeason);
  const poLga = useSeasonLga(lgaSeason, "po");
  const byRound = useMemo(() => {
    const out = { r1: [], r2: [], r3: [], r4: [] };
    for (const s of data?.series || []) {
      if (out[s.round]) out[s.round].push(s);
    }
    return out;
  }, [data]);

  useShareReport({ view: mode, scope, season: mode === "season" ? season : null });
  const lookAhead = season === LOOK_AHEAD;
  // The Look Ahead switch only belongs to the season it projects: it shows
  // on that season (off) and on the Look Ahead (on), and nowhere else.
  const showLookAheadSwitch = lookAhead || season === LOOK_AHEAD_SEASON;
  const laLocked = mode === "season" && lookAhead;
  // No playoffs yet: Combined is the regular season alone, and Playoffs says so.
  const noPlayoffs = !lookAhead && !playoffsBegun(season);
  const inProgress = season === CURRENT_SEASON;

  // The season's VA leaderboard, in whichever scope it's asked for.
  // One team filter for the board and the months beside it, so setting or
  // clearing it in either does both.
  const [team, setTeam] = useState(null);
  // A series or game label tapped in a playoff breakdown on the board jumps
  // down to that series (or game) in the rounds below it. A fresh token per
  // tap, so the same label tapped twice scrolls twice.
  // The same label in By Player's playoff breakdown crosses over first: By
  // Season, Playoffs, that season. The jump names its season, and is let go
  // once the page shows any other season, scope or mode, so it can't fire
  // again on a later visit.
  const [playoffJump, setPlayoffJump] = useState(null);
  const jumpLive = playoffJump && playoffJump.season === season && scope === "playoffs" && mode === "season";
  useEffect(() => { if (playoffJump && !jumpLive) setPlayoffJump(null); }, [playoffJump, jumpLive]);
  const openPlayoffGame = useCallback(({ season: s, team: t, opp, game, name }) => {
    if (!t || !opp) return;
    if (s) {
      setMode("season");
      setScope("playoffs");
      setSeasons((prev) => (prev.includes(s) ? prev : [...prev, s].sort((a, b) => b.localeCompare(a))));
      setSeason(s);
    }
    setPlayoffJump({ season: s || season, pair: pairKey(t, opp), game: game || null, name: name || null, token: Date.now() });
  }, [season]);
  const board = (sc) => (
    <PlayoffLeaderboard team={team} onTeam={setTeam} season={season} lga={lga} scope={sc} pendingNav={seasonNav} onNavigateToPlayer={navigateSeasonToPlayer} onNavHandled={clearSeasonNav} onOpenPlayerSeason={navigatePlayerToSeason} onOpenPlayerRun={navigatePlayerToRun} onOpenInLive={onOpenInLive} onOpenPlayoffGame={sc === "playoffs" ? openPlayoffGame : null} />
  );

  const tabCls = (active) =>
    `flex-1 text-[10px] uppercase tracking-widest px-3 py-2 border ${active ? "bg-stone-900 text-white border-stone-900" : "bg-white text-stone-600 border-stone-300 hover:bg-stone-50"}`;

  // A control the Look Ahead locks: greyed out, nothing else.
  const lockedCls = (size) => `flex-1 uppercase border border-stone-200 bg-stone-100 text-stone-300 cursor-not-allowed ${size}`;
  const scopeCls = (active) =>
    `flex-1 text-[9px] uppercase tracking-wider px-2 py-1.5 border ${active ? "bg-stone-700 text-white border-stone-700" : "bg-white text-stone-500 border-stone-300 hover:bg-stone-50"}`;

  return (
    <LookAheadNavProvider value={openLookAhead}>
    <div>
      <LastNight onOpenPlayer={navigatePlayerToSeason} liveNight={liveNight} onOpenInLive={onOpenInLive}
        onOpenInSeason={navigateToGame} />
      <div className="mb-2 flex gap-2">
        {/* While the Look Ahead is on, the switch is the only way out: the
            tabs, scope row and season list above it are locked. */}
        <button onClick={() => setMode("season")} disabled={laLocked} className={tabCls(mode === "season")}>By Season</button>
        <button onClick={() => setMode("player")} disabled={laLocked}
          className={laLocked ? lockedCls("text-[10px] tracking-widest px-3 py-2") : tabCls(mode === "player")}>By Player</button>
      </div>
      {/* The projection is a regular season with no games yet, so on the Look
          Ahead the scope row stays put but locks on Regular Season: the other
          two are greyed out and can't be tapped. */}
      {(() => {
        const locked = laLocked;
        const shown = locked ? "regular" : scope;
        const btn = (key, label) => {
          const off = locked && key !== "regular";
          return (
            <button key={key} type="button" disabled={off} aria-disabled={off}
              title={off ? "The Look Ahead projects the regular season only" : undefined}
              onClick={() => !locked && setScope(key)}
              className={off
                ? lockedCls("text-[9px] tracking-wider px-2 py-1.5")
                : scopeCls(shown === key)}>
              {label}
            </button>
          );
        };
        return (
          <div className="mb-2 flex gap-1.5">
            {btn("combined", "Combined")}
            {btn("regular", "Regular Season")}
            {btn("playoffs", "Playoffs")}
          </div>
        );
      })()}
      {/* How the games are PRICED (LG AVG / USG-ADJ, VA / VA+) lives in
          Advanced settings, opened from the sliders icon on either board. */}

      {mode === "player" ? (
        <PlayerExplorer
          scope={scope}
          onOpenTeamSeason={navigateSeasonToTeam}
          onOpenPlayoffGame={openPlayoffGame}
          pendingPlayer={playerNav}
          onPlayerNavHandled={clearPlayerNav}
        />
      ) : (
        <>
          {/* On the Look Ahead the whole card turns the switch's gold, so the
              projected season reads as a different kind of page at a glance. */}
          <div className={`mb-4 p-3 border ${lookAhead ? "bg-amber-50 border-amber-400" : "bg-white border-stone-300"}`}>
            <div className="flex items-center justify-between gap-2 mb-1 min-h-4">
              <label htmlFor="explore-season" className={`text-[10px] uppercase tracking-widest block ${lookAhead ? "text-amber-800" : "text-stone-500"}`}>Season</label>
              {/* A small switch, not a banner: off on a real season, on (gold)
                  on the Look Ahead, in the same spot both times. Only shown
                  on the season the Look Ahead projects. */}
              {showLookAheadSwitch && <button
                type="button"
                role="switch"
                aria-checked={lookAhead}
                aria-label={`${LOOK_AHEAD_SEASON} Look Ahead`}
                onClick={() => setSeason(lookAhead ? LOOK_AHEAD_SEASON : LOOK_AHEAD)}
                className="shrink-0 inline-flex items-center gap-1.5"
              >
                <span className={`text-[10px] font-bold uppercase tracking-wider ${lookAhead ? "text-amber-900" : "text-stone-500"}`}>Look Ahead</span>
                <span aria-hidden="true" className={`relative inline-block w-7 h-4 rounded-full transition-colors ${lookAhead ? "bg-amber-500" : "bg-stone-300"}`}>
                  <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white shadow transition-all ${lookAhead ? "left-3.5" : "left-0.5"}`} />
                </span>
              </button>}
            </div>
            <select
              id="explore-season"
              value={season}
              onChange={(e) => setSeason(e.target.value)}
              disabled={laLocked}
              className={`w-full text-sm font-bold border px-2 py-1.5 ${lookAhead ? "text-amber-900/80 bg-amber-50 border-amber-300 cursor-not-allowed appearance-none" : "text-stone-900 bg-white border-stone-300"}`}
            >
              {seasons.map((s) => (
                <option key={s} value={s}>{s === LOOK_AHEAD ? `${LOOK_AHEAD_SEASON} · Look Ahead` : s === CURRENT_SEASON ? `${s} · In progress` : s}</option>
              ))}
            </select>
            <div className={`text-[10px] mt-1 italic ${lookAhead ? "text-amber-700" : "text-stone-400"}`}>
              {lookAhead
                ? `Projected from regular seasons via Basketball-Reference${LOOK_AHEAD_SEASON === CURRENT_SEASON ? `, updated with every ${LOOK_AHEAD_SEASON} game played` : ""}; rosters via ESPN.`
                : "Box scores via ESPN and Basketball-Reference."}
            </div>
          </div>

          {lookAhead ? (
            // look-ahead-page gives its cards a faint gold edge (globals.css).
            <div className="look-ahead-page"><LookAhead target={laTarget} onTargetHandled={clearLaTarget} /></div>
          ) : scope === "regular" || (scope === "combined" && noPlayoffs) ? (
            // The season under way lists its games first, then the board.
            inProgress ? (
              <>
                <RegularSeasonMonths season={season} lga={lga} team={team} onTeam={setTeam} paged focus={gameNav} onFocusHandled={clearGameNav} />
                {board("regular")}
              </>
            ) : (
              <>
                {board("regular")}
                <RegularSeasonMonths season={season} lga={lga} team={team} onTeam={setTeam} focus={gameNav} onFocusHandled={clearGameNav} />
              </>
            )
          ) : scope === "playoffs" && noPlayoffs ? (
            <div className="text-[10px] text-stone-400 italic py-4 text-center">The {season} playoffs start in April — the regular season is under way.</div>
          ) : (
            <>
              {/* Combined keeps its leaderboard up while the games load, then
                  runs in calendar order: the regular season's months, then the
                  same bracket the Playoffs scope shows. */}
              {scope === "combined" && (
                <>
                  {board(scope)}
                  <RegularSeasonMonths season={season} lga={lga} team={team} onTeam={setTeam} grouped focus={gameNav} onFocusHandled={clearGameNav} />
                </>
              )}
              {loading && <div className="text-[10px] text-stone-500 italic py-4 text-center">Loading {season} playoffs…</div>}
              {error && !loading && <div className="text-[10px] text-red-600 py-4 text-center px-2 break-words">Couldn’t load games — {error}</div>}
              {!loading && !error && data && (
                <>
                  {scope === "playoffs" && board(scope)}
                  {(["r1", "r2", "r3", "r4"]).map((rk) => (
                    <ExploreRoundSection key={rk} roundKey={rk} series={byRound[rk]} lga={poLga} season={season} jump={jumpLive ? playoffJump : null} />
                  ))}
                  {data.series && data.series.length === 0 && (
                    <div className="text-[10px] text-stone-400 italic py-4 text-center">No playoff games found for {season}</div>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
    </LookAheadNavProvider>
  );
}
