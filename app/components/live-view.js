"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BoxscoreTable, LiveGameBanner, SHOT_CATS, syncedGame } from "./boxscore";
import { valueAdd, valueAddByCategory } from "../scoring";
import { TeamScoreCard } from "./scoreboard";
import { gameLeader } from "../lib/leader";
import { useVAMode } from "../lib/va-mode";
import { normalizeName, teamColor, teamInk, trimFixed } from "../lib/format";
import { percentile, teamSums, tapeMeasures } from "../lib/team-context";
import { useSeasonContext } from "../lib/use-season-context";
import { etDate, seasonOf } from "../lib/regular-season-games";
import { availability } from "../lib/injuries";
import { scrollBehavior } from "../lib/motion";
import { seasonAhead } from "../api/_lib/live-games";

// The Live tab: today's games, the ones on now at the top. Once the day's
// games are over (or before the first tips) it's NBA Today instead: the next
// slate's schedule (and every day after it this season, a tab each) over the
// last slate's finals. Built from the
// playoff tracker's live pieces (CurrentView's sync strip, the bracket's game
// banners, the "Today's Upcoming Games" card) with the draft taken out, so it
// works any night of the season. Games come from /api/live; each live banner
// polls its own box score and shows the top five by Value Added (a final
// keeps its top five up too), and tapping one opens the full box with
// players split On Court / Bench. A player's card
// here is one game's: every category, and the game's place in his team's
// season.

// The slate re-polls this often while a game is on, and much less when
// nothing is (so a game tipping off still turns up on its own).
const LIVE_POLL = 30000;
const IDLE_POLL = 5 * 60000;
const INJURY_POLL = 10 * 60000;

// Live red, later grey, final black, in the slate summary.
const STATUS_INK = { 1: "text-stone-400", 2: "text-red-600", 3: "text-stone-900" };

const KIND_LABEL = { preseason: "Preseason", playoffs: "Playoffs", playin: "Play-In", allstar: "All-Star" };

function dayLabel(date) {
  if (!date) return "Today";
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
}

// A slate's heading in NBA Today, by where its day sits from today (Eastern,
// the NBA's day): "Today’s Games", "Yesterday’s Games", or past those the
// weekday.
const todayEt = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
function slateTitle(date) {
  const diff = Math.round((Date.parse(date) - Date.parse(todayEt())) / 864e5);
  const day = diff === 0 ? "Today" : diff === -1 ? "Yesterday" : diff === 1 ? "Tomorrow"
    : new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return `${day}’s Games`;
}

function TeamTag({ side }) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span className="font-bold tabular-nums" style={{ color: teamInk(side.tri) }}>{side.tri}</span>
      {side.record && <span className="text-[9px] text-stone-400 tabular-nums">{side.record}</span>}
    </span>
  );
}

function SectionHeader({ title, count, live, sub }) {
  return (
    <div className="flex items-baseline justify-between gap-3 mb-2.5 pb-1.5 border-b-2 border-stone-900">
      <h2 className="headline text-stone-900 flex items-center gap-2 min-w-0">
        {live && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse"></span>}
        {title}
        {sub && <span className="font-normal tracking-wider text-stone-500">{sub}</span>}
      </h2>
      {count != null && <span className="shrink-0 whitespace-nowrap text-[10px] uppercase tracking-wider text-stone-500 tabular-nums">{count} game{count === 1 ? "" : "s"}</span>}
    </div>
  );
}

// A day tab's label: "Thu, Dec 10".
function shortDay(date) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

// Up Next's days to come, one at a time: the day's heading and games, with a
// strip of day tabs under the heading that scrolls sideways through the rest
// of the season. Tap a tab, or swipe the games left or right, to move between
// days. `list` draws a day's games. A day that comes without its games
// (`games: null`) loads them from /api/schedule when it's first opened.
function UpcomingDays({ slates, list }) {
  const [pickedDate, setPickedDate] = useState(null);
  const found = slates.findIndex((s) => s.date === pickedDate);
  const at = found >= 0 ? found : 0;
  const slate = slates[at];
  const [loaded, setLoaded] = useState({}); // date -> games, or "error"
  const games = slate.games || loaded[slate.date];
  useEffect(() => {
    if (slate.games || loaded[slate.date] !== undefined) return;
    const date = slate.date;
    setLoaded((l) => ({ ...l, [date]: null }));
    fetch(`/api/schedule?date=${date}`)
      .then((r) => r.json())
      .then((d) => setLoaded((l) => ({ ...l, [date]: Array.isArray(d?.games) ? d.games : "error" })))
      .catch(() => setLoaded((l) => ({ ...l, [date]: "error" })));
  }, [slate, loaded]);
  const go = (i) => setPickedDate(slates[Math.max(0, Math.min(slates.length - 1, i))].date);
  // Center the picked tab in the strip (as near as its ends allow), without
  // moving the page, so the next day over is always there to tap. The strip
  // is `relative`, so a tab's offsetLeft is measured from its start.
  const strip = useRef(null);
  useEffect(() => {
    const el = strip.current, tab = el?.children[at];
    if (!el || !tab) return;
    el.scrollTo({ left: tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2, behavior: scrollBehavior() });
  }, [at]);
  // While the picked tab sits centered with days scrolled off to its left, a
  // light arrow at the strip's left end goes back to the first day. Scrolling
  // the strip by hand off that center puts the arrow away.
  const [centered, setCentered] = useState(false);
  const checkCentered = useCallback(() => {
    const el = strip.current, tab = el?.children[at];
    if (!el || !tab) return setCentered(false);
    const off = tab.offsetLeft + tab.offsetWidth / 2 - (el.scrollLeft + el.clientWidth / 2);
    setCentered(at > 0 && el.scrollLeft > 1 && Math.abs(off) < 4);
  }, [at]);
  useEffect(() => { checkCentered(); }, [checkCentered]);
  // A swipe is a mostly-sideways drag of 50px or more; anything else is a
  // tap or a scroll and is left alone.
  const start = useRef(null);
  const onTouchStart = (e) => { start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
  const onTouchEnd = (e) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) >= 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(at + (dx < 0 ? 1 : -1));
  };
  return (
    <>
      <SectionHeader title={slateTitle(slate.date)} count={Array.isArray(games) ? games.length : null} />
      {slates.length > 1 ? (
        <div className="relative mb-2">
        <div ref={strip} role="tablist" aria-label="Upcoming days" onScroll={checkCentered}
          className="relative flex gap-1.5 overflow-x-auto no-scrollbar">
          {slates.map((s, i) => (
            <button key={s.date} type="button" role="tab" aria-selected={i === at} onClick={() => go(i)}
              className={`shrink-0 w-[5.75rem] py-1.5 text-[10px] uppercase tracking-wider tabular-nums whitespace-nowrap border ${i === at
                ? "bg-white border-stone-900 text-stone-900 font-bold"
                : "bg-white border-stone-300 text-stone-600 hover:bg-stone-50"}`}>
              {shortDay(s.date)}
            </button>
          ))}
        </div>
          <button type="button" onClick={() => go(0)} aria-label={`Back to ${shortDay(slates[0].date)}`} tabIndex={centered ? 0 : -1}
            className={`absolute inset-y-0 left-0 w-12 flex items-center pl-1 text-stone-500 bg-gradient-to-r from-stone-100 via-stone-100/95 to-transparent transition-opacity duration-200 ${centered ? "opacity-100" : "opacity-0 pointer-events-none"}`}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 3 5 8l5 5" />
            </svg>
          </button>
        </div>
      ) : (
        <div className="-mt-1 mb-2 text-[10px] uppercase tracking-wider text-stone-500">{dayLabel(slate.date)}</div>
      )}
      <div key={slate.date} role={slates.length > 1 ? "tabpanel" : undefined} className="touch-pan-y"
        onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {Array.isArray(games) && games.length ? list(games) : (
          <div className="mb-6 py-4 text-center text-[11px] text-stone-500 border border-dashed border-stone-300 bg-white">
            {Array.isArray(games) ? "No games this day." : games === "error" ? "Couldn’t load this day’s games." : "Loading games…"}
          </div>
        )}
      </div>
    </>
  );
}

// A tapped team's game beside its opponent's, line by line, for its card's
// tale of the tape: { opp, rows }, each row { key, label, own, opp, share }
// with `share` the selected team's part of the bar, always read as "more is
// better" for it. The measures are lib/team-context.js tapeMeasures: 2P / 3P
// / FT Value Added (with the selected team's makes, attempts and percentage
// beside its figure, and the opponent's makes, attempts and percentage in
// place of its VA), DEF PPP, wTRB% and Poss Ratio — labeled 2P, 3P, FT,
// Def PPP, wTRB and POSS. A shooting bar splits on
// the two teams' percentiles among the season's team-games (`dist`, from the
// card's context): VA sits either side of zero, and two small figures of
// opposite sign would otherwise fill the bar. Without the season to hand it
// splits on the gap between the two, against 10 points of VA. DEF PPP's bar
// is turned round, lower being better.
function teamTape(box, tri, lga, dist) {
  const ownT = [box?.away, box?.home].find((t) => t?.tri === tri);
  const oppT = [box?.away, box?.home].find((t) => t && t.tri !== tri);
  if (!ownT?.players || !oppT?.players) return null;
  const [own, opp] = [teamSums(ownT.players), teamSums(oppT.players)];
  const [o, d] = [tapeMeasures(own, opp, lga), tapeMeasures(opp, own, lga)];
  const shootingShare = (key) => {
    const [po, pd] = [percentile(dist?.[key], o[key]), percentile(dist?.[key], d[key])];
    if (po == null || pd == null) return Math.min(Math.max(0.5 + (o[key] - d[key]) / 20, 0), 1);
    return po + pd > 0 ? po / (po + pd) : 0.5;
  };
  return {
    opp: oppT.tri,
    rows: tapeRows(o, d, own, opp, 1, shootingShare, (v) => v / (v + 1)),
  };
}

// The tape's six lines from the two sides' measures (`o` the tapped team's,
// `d` the other's) and box-score sums (`own`, `opp`, over `gp` games: the
// makes and attempts beside a shooting line are per game). `shootingShare`
// (key) and `possShare` (the tapped team's Poss Ratio) give those lines'
// bars; DEF PPP's is turned round, lower being better, and wTRB's is the
// tapped team's part of the two figures.
function tapeRows(o, d, own, opp, gp, shootingShare, possShare) {
  const split = (a, b) => (Math.abs(a) + Math.abs(b) > 0 ? 0.5 + (a - b) / (2 * (Math.abs(a) + Math.abs(b))) : 0.5);
  const fmt = (v, f) => (v == null ? "–" : f(v));
  const fmtPct = (v) => `${trimFixed(v, 1)}%`;
  const fmtVA = (v) => (trimFixed(v, 1) === "0" ? "0" : `${v >= 0 ? "+" : "−"}${trimFixed(Math.abs(v), 1)}`);
  // A season's line leads with the percentage, so a narrow card trims the
  // per-game makes and attempts rather than it.
  const line = (made, att) => {
    const [ma, pct] = [`${trimFixed(made / gp, 1)}/${trimFixed(att / gp, 1)}`, att ? fmtPct(100 * made / att) : "–"];
    return gp > 1 ? `${pct} · ${ma}` : `${ma} · ${pct}`;
  };
  const shooting = (key, [made, att], [oppMade, oppAtt]) => ({
    key, label: key, own: fmtVA(o[key]), note: line(made, att), opp: line(oppMade, oppAtt), share: shootingShare(key),
  });
  return [
    shooting("2P", [own.fgm - own.tpm, own.fga - own.tpa], [opp.fgm - opp.tpm, opp.fga - opp.tpa]),
    shooting("3P", [own.tpm, own.tpa], [opp.tpm, opp.tpa]),
    shooting("FT", [own.ftm, own.fta], [opp.ftm, opp.fta]),
    { key: "def", label: "Def PPP", own: fmt(o.def, (v) => trimFixed(v, 2)), opp: fmt(d.def, (v) => trimFixed(v, 2)), share: split(d.def || 0, o.def || 0) },
    { key: "reb", label: "wTRB", own: fmt(o.reb, fmtPct), opp: fmt(d.reb, fmtPct), share: o.reb != null && d.reb != null ? o.reb / (o.reb + d.reb) : 0.5 },
    { key: "poss", label: "POSS", own: fmt(o.poss, (v) => trimFixed(v, 2)), opp: fmt(d.poss, (v) => trimFixed(v, 2)), share: o.poss ? possShare(o.poss, d.poss) : 0.5 },
  ];
}

// The pregame tape: a team's season so far beside its opponent's, the same
// six lines as a game's (teamTape) but each side's season averages — its
// own measures over its games (lib/team-context.js tapeMeasures), makes and
// attempts per game. The bars split on where the two seasons sit among the
// league's (`teamDist`). Null until both teams have played.
function seasonTape(ownCtx, oppCtx, oppTri, lga) {
  const [a, b] = [ownCtx?.season, oppCtx?.season];
  if (!a?.gp || !b?.gp) return null;
  const [o, d] = [tapeMeasures(a.own, a.opp, lga, a.gp), tapeMeasures(b.own, b.opp, lga, b.gp)];
  const dist = ownCtx.teamDist;
  const shootingShare = (key) => {
    const [po, pd] = [percentile(dist?.[key], o[key]), percentile(dist?.[key], d[key])];
    if (po == null || pd == null) return Math.min(Math.max(0.5 + (o[key] - d[key]) / 20, 0), 1);
    return po + pd > 0 ? po / (po + pd) : 0.5;
  };
  // Per-game lines need each side's own games: scale the opponent's sums to
  // the tapped team's count so tapeRows' one divisor reads both right.
  const scaled = Object.fromEntries(Object.entries(b.own).map(([k, v]) => [k, v * a.gp / b.gp]));
  return { opp: oppTri, rows: tapeRows(o, d, a.own, scaled, a.gp, shootingShare, (x, y) => (y ? x / (x + y) : 0.5)) };
}

// The pregame tape with its shooting lines the projection's: each side's
// predicted makes, attempts and percentage (lib/team-context.js projectScore
// `shots`, built from the players in) and the VA they come to, the bars
// split as a game's are (teamTape) on the season's team-games (`dist`). The
// other three lines stay the seasons so far. `tape` is seasonTape's.
function projectedTape(tape, own, opp, lga, dist) {
  if (!tape || !own || !opp) return tape;
  const [o, d] = [tapeMeasures(own, opp, lga), tapeMeasures(opp, own, lga)];
  const shootingShare = (key) => {
    const [po, pd] = [percentile(dist?.[key], o[key]), percentile(dist?.[key], d[key])];
    if (po == null || pd == null) return Math.min(Math.max(0.5 + (o[key] - d[key]) / 20, 0), 1);
    return po + pd > 0 ? po / (po + pd) : 0.5;
  };
  return { ...tape, rows: [...tapeRows(o, d, own, opp, 1, shootingShare, () => 0.5).slice(0, 3), ...tape.rows.slice(3)] };
}

// A tape with the opponent's score on the scoreboard (which a live game
// keeps current) for its header.
const withScore = (tape, oppScore) => tape && { ...tape, oppScore };

// A team's game number this season, off its record: the record counts a
// final already, a live game not yet. Unknown for a playoff game (the record
// is the regular season's) or a feed without records.
function teamGameNumber(side, g) {
  const m = (side.record || "").match(/^(\d+)-(\d+)$/);
  if (!m || !["regular", "preseason"].includes(g.kind)) return null;
  return Number(m[1]) + Number(m[2]) + (g.gameStatus === 2 ? 1 : 0) || null;
}

// A game's place on the page, for the slate summary to scroll to.
const gameAnchor = (g) => `live-game-${g.gameId}`;

// One game: the competition's scoreboard, away card beside home card, each
// team's record under its card, then the banner for the clock and the box score.
// Tapping a card narrows the game to that team: its card alone, framed in its
// color with its tale of the tape against the opponent, over its whole box. Tapping it
// again brings the other side back; tapping the opponent's name and score in
// it swaps to the opponent's. `focus` (About Last Night's tap) narrows
// the game to the player's team and opens his card (`focus.scroll: false`
// opens it where it is, without scrolling to it). Explore's regular-season
// days use it too, handing in their own `lga` and `boxLoader` (a baked box).
// `context`, when given, is (tri) -> the team's regular season through this
// game (lib/use-season-context.js: { record, place, conf, ranks, dist }) or
// null: its record fills the row under the cards where the feed carries none
// (Explore's games), and a tapped card takes the record inside, beside the
// score, with the conference place under it and the league ranks down its
// tape. `onTeamPick` hears a tapped side's team (Explore's month narrows its
// games to it, the Live tab starts loading the season); with `keepInView`
// the card keeps its place on screen as the games around it come and go.
// Tapping a shooting line of the tape sorts the box below by that
// category's VA, with its makes, attempts and percentage. A final's box is
// followed by the team's players who didn't play, under Out (with `context`);
// a live game's by the ones `injuries` (the league's report, /api/injuries)
// rules out.
export function GameCard({ g: feedGame, lgaFor, baselineSeason, lga: lgaIn, boxLoader, focus, onFocusHandled, onTeamPick, keepInView, context, injuries }) {
  const [box, setBox] = useState(null);
  // A live game's score is read from its box once that's loaded, so the
  // cards above never run ahead of (or behind) the player lines below.
  const g = useMemo(() => syncedGame(feedGame, box), [feedGame, box]);
  const lga = lgaIn || lgaFor(baselineSeason, g.kind === "playoffs" ? "po" : "rs");
  const kind = KIND_LABEL[g.kind];
  // The index scope and season a player's card reads his season so far from:
  // the regular season's or the playoffs', in the season the game is in.
  const soFarScope = g.kind === "regular" ? "regular" : g.kind === "playoffs" ? "playoffs" : null;
  const soFarDate = g.gameDateTimeUTC ? etDate(g.gameDateTimeUTC) : null;
  const seasonSoFar = useMemo(
    () => (soFarScope && soFarDate ? { scope: soFarScope, season: seasonOf(new Date(`${soFarDate}T12:00:00Z`)) } : null),
    [soFarScope, soFarDate]
  );
  const [team, setTeam] = useState(null);
  // The shooting category ("2P" / "3P" / "FT") the box is sorted by.
  const [cat, setCat] = useState(null);
  const cardRef = useRef(null);
  useEffect(() => { if (focus) { setTeam(focus.team); onTeamPick?.(focus.team); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (tri) => {
    setTeam(tri);
    setCat(null);
    if (!tri) return;
    onTeamPick?.(tri);
    if (keepInView) requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: "start" }));
  };

  const leader = gameLeader(g);
  const ctxOf = (side) => {
    const c = context?.(side.tri) ?? null;
    return side.record ? { ...c, record: side.record } : c;
  };
  const gameNumberFor = (tri) => {
    const side = [g.away, g.home].find((s) => s.tri === tri);
    return side ? teamGameNumber({ record: ctxOf(side)?.record }, g) : null;
  };
  const ctx = team ? ctxOf([g.away, g.home].find((s) => s.tri === team)) : null;
  const records = team ? [] : [g.away, g.home].map((side) => ctxOf(side)?.record);
  const sides = [[g.away, g.home, false], [g.home, g.away, true]].filter(([side]) => !team || side.tri === team);
  // The tapped team's Out, each his season per game, faded, as the pregame
  // card's are. A final's are its players this season with no minutes in the
  // game; a live game's, where a man with none may yet check in, the ones the
  // injury report rules out (the pregame card's own), less anyone who has
  // played after all.
  const isLive = g.gameStatus === 2;
  const teamBox = team && (isLive || g.gameStatus === 3) ? [box?.away, box?.home].find((t) => t?.tri === team) : null;
  const played = teamBox?.players?.length ? new Set(teamBox.players.filter((p) => p.mp > 0).map((p) => normalizeName(p.name))) : null;
  const ruledOut = isLive && played && ctx?.players ? availability(ctx.players, injuries?.players, team).out : null;
  const teamOut = played && ctx?.players && (!isLive || ruledOut.size)
    ? seasonLines(ctx.players, lga, cat).filter((p) => !played.has(normalizeName(p.name)) && (!isLive || ruledOut.has(normalizeName(p.name))))
      .map((p) => ({ ...p, rowKey: `out-${p.team}-${p.name}`, faded: true }))
    : null;
  return (
    <div
      id={gameAnchor(g)}
      ref={cardRef}
      className={`mb-3 p-2 rounded scroll-mt-3 ${team ? "bg-white border-2" : "bg-stone-50 border border-stone-200"}`}
      style={team ? { borderColor: teamColor(team) } : undefined}
    >
      <div className="relative flex gap-4">
        {sides.map(([side, other, right]) => (
          <button
            key={side.tri}
            onClick={() => pick(team ? null : side.tri)}
            aria-pressed={!!team}
            className="flex-1 flex text-left"
          >
            <TeamScoreCard side={side} ahead={side.tri === leader} right={right} tape={team ? withScore(teamTape(box, team, lga, ctx?.dist), other.score) : null} context={ctx}
              cat={cat} onCat={(k) => setCat(cat === k ? null : k)} onOpp={() => pick(other.tri)} />
          </button>
        ))}
        {/* In the gap, halfway down the cards. */}
        {!team && <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 flex items-center text-xs font-bold text-stone-400">@</span>}
      </div>
      {records.some(Boolean) && <div className="flex gap-4 text-sm font-bold tabular-nums tracking-widest">
        {sides.map(([side, , right], i) => (
          <div key={side.tri} className={`flex-1 px-3 py-1.5 ${right ? "text-right" : ""}`} style={{ color: teamInk(side.tri) }}>
            {records[i] || "–"}
          </div>
        ))}
      </div>}
      <LiveGameBanner
        liveGame={feedGame}
        gameLabel={kind}
        lga={lga}
        teams={{}}
        useTeamColor
        boxSrc={g.boxSrc || undefined}
        boxLoader={boxLoader}
        hideScore
        teamFilter={team}
        onTeamClear={() => pick(null)}
        teamCat={cat}
        teamOut={teamOut}
        onBox={setBox}
        singleGame
        finalTop5
        seasonSoFar={seasonSoFar}
        gameNumberFor={gameNumberFor}
        focusPlayer={focus?.name}
        focusScroll={focus?.scroll !== false}
        focusToken={focus}
        onFocusHandled={onFocusHandled}
      />
    </div>
  );
}

// A game yet to tip, narrowed to one team: its card holds the pregame
// projection (lib/team-context.js projectScore) where a game's score would
// be, its opponent's opposite, and its tale of the tape over the two teams'
// seasons so far (seasonTape) with the team's league ranks; under it the
// team's players, each his season per game (seasonLines). Tapping a
// shooting line of the tape sorts the players by that category's VA, with
// their makes, attempts and percentage, as a game's card does its box.
// `context` is the Live tab's (tri, date) -> season so far
// (lib/use-season-context.js), loading until it isn't. Tapping the card
// closes it; tapping the opponent's name and score in it swaps to the
// opponent's card (`onSwap`).
// `injuries` is the league's injury report (/api/injuries; null while it
// loads, `players` null when it couldn't be read). With it the players split
// into In and Out (the ones ruled out, faded), and the projection is
// made for the players in on both sides: the score, and the shooting lines
// of the tape, which are then the game's predicted ones rather than the
// season's (projectedTape).
function PregameCard({ g, tri, lga, context, injuries, onClose, onSwap }) {
  const date = g.gameDateTimeUTC ? etDate(g.gameDateTimeUTC) : null;
  const right = tri === g.home.tri;
  const [side, other] = right ? [g.home, g.away] : [g.away, g.home];
  const ctxOf = (s) => {
    const c = context?.(s.tri, date) ?? null;
    return s.record ? { ...c, record: s.record } : c;
  };
  const [ctx, oppCtx] = [ctxOf(side), ctxOf(other)];
  const report = injuries?.players || null;
  const avail = useMemo(() => availability(ctx?.players, report, tri), [ctx?.players, report, tri]);
  const oppAvail = useMemo(() => availability(oppCtx?.players, report, other.tri), [oppCtx?.players, report, other.tri]);
  const out = useMemo(() => new Set([...avail.out.keys(), ...oppAvail.out.keys()]), [avail, oppAvail]);
  const proj = useMemo(() => ctx?.project?.(g.away.tri, g.home.tri, out), [ctx?.project, g.away.tri, g.home.tri, out]);
  const sidesOf = (v) => (v ? (right ? [v.home, v.away] : [v.away, v.home]) : [null, null]);
  const [own, opp] = sidesOf(proj);
  const [ownShots, oppShots] = sidesOf(proj?.shots);
  const tape = projectedTape(seasonTape(ctx, oppCtx, other.tri, lga), ownShots, oppShots, lga, ctx?.dist);
  const [cat, setCat] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const sections = useMemo(() => {
    const rows = seasonLines(ctx?.players, lga, cat).map((p) => {
      const row = { ...p, rowKey: `${p.team}-${p.name}` };
      return avail.out.has(normalizeName(p.name)) ? { ...row, isOut: true, faded: true } : row;
    });
    return [
      { label: "In", rows: rows.filter((p) => !p.isOut), tone: "text-stone-700" },
      { label: "Out", rows: rows.filter((p) => p.isOut), tone: "text-red-700" },
    ];
  }, [ctx?.players, lga, cat, avail]);
  const players = sections.flatMap((s) => s.rows);
  const reportNote = !injuries ? "Loading the injury report…"
    : !report ? "Injury report unavailable · everyone shown as playing"
    : `Injury report as of ${new Date(injuries.asOf).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  const seasonSoFar = useMemo(() => (date ? { scope: "regular", season: seasonOf(new Date(`${date}T12:00:00Z`)) } : null), [date]);
  return (
    <div className="my-2 p-2 rounded bg-white border-2" style={{ borderColor: teamColor(tri) }}>
      <button onClick={onClose} className="w-full flex text-left">
        <TeamScoreCard
          side={{ tri, score: own == null ? "–" : Math.round(own) }}
          ahead={own != null && Math.round(own) > Math.round(opp)}
          right={right}
          tape={tape ? { ...tape, oppScore: opp == null ? null : Math.round(opp) } : null}
          context={ctx}
          kicker="Projected"
          cat={cat}
          onCat={(k) => setCat(cat === k ? null : k)}
          onOpp={onSwap}
        />
      </button>
      {players.length > 0 && (
        <div className="mt-2 px-1">
          <div className="flex items-baseline justify-between gap-2 py-1 text-[9px] text-stone-500">
            <span className="uppercase tracking-widest shrink-0">Season per game{cat ? ` · by ${cat} VA` : ""}</span>
            <span className="truncate text-stone-400">{reportNote}</span>
          </div>
          <BoxscoreTable sections={sections} expandedKey={expanded} setExpandedKey={setExpanded} lga={lga} teams={{}} useTeamColor cat={cat} seasonSoFar={seasonSoFar} />
          {ownShots && (
            <div className="pt-2 text-[9px] leading-snug text-stone-400">
              The score and the 2P, 3P and FT lines are projected for the players in{report ? "" : " (the full roster, without an injury report)"}; Def PPP, wTRB and POSS are the season so far.
            </div>
          )}
        </div>
      )}
      {proj?.math && <ProjectionMath math={proj.math} away={g.away.tri} home={g.home.tri} proj={proj} />}
      {!tape && (
        <div className="pt-2 text-center text-[10px] uppercase tracking-wider text-stone-400">
          {ctx?.project ? "No season averages until both teams have played" : "Loading the season…"}
        </div>
      )}
    </div>
  );
}

// The pregame projection worked through (lib/team-context.js projectScore
// `math`), behind a "Show the math" toggle: the league's points per
// possession and pace, then each side's offense, defense and pace — its
// season so far, the prior its projected wins give, the blend of the two at
// its games played, and tonight's lineup factor on the offense — then the
// possessions and the points they come to, away beside home.
function ProjectionMath({ math, away, home, proj }) {
  const [open, setOpen] = useState(false);
  const [a, h] = [math.away, math.home];
  const f3 = (v) => (v == null ? "–" : v.toFixed(3));
  const f1 = (v) => (v == null ? "–" : v.toFixed(1));
  const pct = (v) => `${Math.round(100 * v)}%`;
  const signed = (v, d = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;
  const rows = [
    { section: "Prior" },
    { label: "Projected wins", fn: (s) => (s.wins == null ? "none" : f1(s.wins)) },
    { label: "Net rating / 100", fn: (s) => signed(s.net) },
    { section: "Offense (points per possession)" },
    { label: "Season so far", fn: (s) => f3(s.season?.off) },
    { label: "Prior", fn: (s) => f3(s.prior.off) },
    { label: "Weight on season", fn: (s) => `${s.gp}/${s.gp + math.priorGames} = ${pct(s.weight)}` },
    { label: "Blended", fn: (s) => f3(s.blendedOff) },
    { label: "Tonight's lineup", fn: (s) => (s.lineupFactor == null ? "–" : `×${s.lineupFactor.toFixed(3)}`) },
    { label: "Offense", fn: (s) => f3(s.off), strong: true },
    { section: "Defense (points allowed per possession)" },
    { label: "Season so far", fn: (s) => f3(s.season?.def) },
    { label: "Prior", fn: (s) => f3(s.prior.def) },
    { label: "Defense", fn: (s) => f3(s.def), strong: true },
    { section: "Pace (possessions per game)" },
    { label: "Season so far", fn: (s) => f1(s.season?.pace) },
    { label: "Weight on season", fn: (s) => `${s.gp}/${s.gp + math.pacePriorGames} = ${pct(s.paceWeight)}` },
    { label: "Pace", fn: (s) => f1(s.pace), strong: true },
  ];
  const line = (own, other, edge, score) => (
    <>{proj.poss.toFixed(1)} × {f3(own.off)} × {f3(other.def)} ÷ {f3(math.lgPPP)} {edge}{" "}
      = <span className="font-bold text-stone-900">{score.toFixed(1)}</span></>
  );
  return (
    <div className="mt-2 px-1">
      <button onClick={() => setOpen(!open)} className="text-[10px] uppercase tracking-wider text-stone-500 hover:text-stone-900">
        {open ? "▾" : "▸"} Show the math
      </button>
      {open && (
        <div className="mt-1.5 text-[11px] text-stone-600 tabular-nums">
          <div className="pb-1.5 text-stone-500">
            League: {f3(math.lgPPP)} points per possession, {f1(math.lgPace)} possessions a game
            {math.games ? ` (${math.games} team-games this season)` : " (last season's, none played yet)"}.
          </div>
          <table className="w-full">
            <thead>
              <tr className="text-[9px] uppercase tracking-widest text-stone-400 border-b border-stone-200">
                <th className="text-left font-normal py-1"></th>
                <th className="text-right font-normal py-1">{away}</th>
                <th className="text-right font-normal py-1">{home}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => r.section ? (
                <tr key={i}><td colSpan={3} className="pt-2 pb-0.5 text-[9px] uppercase tracking-widest text-stone-400">{r.section}</td></tr>
              ) : (
                <tr key={i} className={r.strong ? "font-bold text-stone-900 border-t border-stone-100" : ""}>
                  <td className="py-0.5 pr-2">{r.label}</td>
                  <td className="py-0.5 text-right">{r.fn(a)}</td>
                  <td className="py-0.5 text-right">{r.fn(h)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 pt-1.5 border-t border-stone-200 space-y-1">
            <div>
              <span className="text-stone-400">Possessions</span> {f1(a.pace)} × {f1(h.pace)} ÷ {f1(math.lgPace)}{" "}
              = <span className="font-bold text-stone-900">{proj.poss.toFixed(1)}</span>
            </div>
            <div><span className="text-stone-400">{away}</span> {line(a, h, `− ${math.homeEdge}`, proj.away)}</div>
            <div><span className="text-stone-400">{home}</span> {line(h, a, `+ ${math.homeEdge}`, proj.home)}</div>
          </div>
          <div className="pt-2 text-[9px] leading-snug text-stone-400">
            Possessions × the side's offense × the other side's defense ÷ the league's, {math.homeEdge} points each way for home court.
            Offense and defense lean on the season by games played over games + {math.priorGames}, pace over games + {math.pacePriorGames};
            the prior is the league's moved a point of net rating per {math.winsPerNet} projected wins over 41, split between the two.
            The lineup factor is tonight's players in against the season's.
          </div>
        </div>
      )}
    </div>
  );
}

// A team's players' season totals (lib/season-to-date.js playerTotals) as
// box-score rows a game per game — counts, minutes and VA each over his own
// games, starting where he started most of them; each keeps his `totals`
// for his breakdown card, which takes a line over `gp` games — sorted by VA, or with
// `cat` (a SHOT_CATS key) by that category's VA (`catVA`) then attempts.
function seasonLines(players, lga, cat) {
  const c = cat && SHOT_CATS[cat];
  const rows = (players || []).filter((p) => p.g > 0).map((p) => {
    const row = { name: p.name, team: p.team, gp: p.g, starter: 2 * p.gs >= p.g };
    const totals = { name: p.name, team: p.team, gp: p.g };
    for (const k of ["mp", "pts", "ast", "stl", "blk", "tov", "drb", "orb", "fgm", "fga", "tpm", "tpa", "ftm", "fta"]) {
      totals[k] = p[k] || 0;
      row[k] = totals[k] / p.g;
    }
    row.reb = row.drb + row.orb;
    totals.reb = totals.drb + totals.orb;
    row.va = valueAdd(row, lga);
    totals.va = valueAdd(totals, lga);
    row.totals = totals;
    if (c) row.catVA = valueAddByCategory(row, lga)[c.va];
    return row;
  });
  return c ? rows.sort((a, b) => b.catVA - a.catVA || c.att(b) - c.att(a)) : rows.sort((a, b) => b.va - a.va);
}

// Games yet to tip, a line each. In the regular season, with `context`
// given, a team's name opens its pregame card (PregameCard) under the line,
// `onTeamPick` hearing it; tapping it again, or the card, closes it.
function UpcomingList({ games, lga, context, injuries, onTeamPick }) {
  const [open, setOpen] = useState({}); // gameId -> tri
  const toggle = (g, tri) => {
    setOpen((o) => ({ ...o, [g.gameId]: o[g.gameId] === tri ? null : tri }));
    onTeamPick?.(tri);
  };
  return (
    <div className="mb-6 p-3 bg-white border border-stone-300">
      <div className="space-y-1">
        {games.map((g) => {
          const d = g.gameDateTimeUTC ? new Date(g.gameDateTimeUTC) : null;
          const timeStr = d && g.gameStatusText !== "TBD"
            ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
            : "TBD";
          const tv = (g.broadcasters || []).join(", ");
          const tappable = context && g.kind === "regular" && g.gameDateTimeUTC;
          const tag = (side) => (tappable ? (
            <button type="button" onClick={() => toggle(g, side.tri)} aria-pressed={open[g.gameId] === side.tri}
              className={`rounded px-0.5 -mx-0.5 hover:bg-stone-100 ${open[g.gameId] === side.tri ? "bg-stone-100" : ""}`}>
              <TeamTag side={side} />
            </button>
          ) : <TeamTag side={side} />);
          return (
            <div key={g.gameId} id={gameAnchor(g)} className="scroll-mt-3">
              {/* Fixed-width columns so every line's @ lines up; the TV
                  listing takes what's left, on one line. */}
              <div className="flex items-center gap-2 text-xs">
                <span className="tabular-nums text-[10px] text-stone-500 w-14 shrink-0 whitespace-nowrap">{timeStr}</span>
                <span className="w-[4.5rem] shrink-0 whitespace-nowrap">{tag(g.away)}</span>
                <span className="text-stone-400 shrink-0">@</span>
                <span className="w-[4.5rem] shrink-0 whitespace-nowrap">{tag(g.home)}</span>
                <span className="flex-1 min-w-0 text-right text-[9px] uppercase tracking-wider text-stone-500 truncate">{tv}</span>
              </div>
              {open[g.gameId] && (
                <PregameCard key={open[g.gameId]} g={g} tri={open[g.gameId]} lga={lga} context={context} injuries={injuries}
                  onClose={() => setOpen((o) => ({ ...o, [g.gameId]: null }))}
                  onSwap={(tri) => setOpen((o) => ({ ...o, [g.gameId]: tri }))} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// The slate at a glance: its day, how many games are live / later / final,
// and every game's line, colored by where it stands. Tapping a line scrolls
// down to that game.
function SlateSummary({ date, games }) {
  const count = (status) => games.filter((g) => g.gameStatus === status).length;
  return (
    <div className="mb-5 p-3 bg-white border-2 border-stone-900">
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-xs uppercase tracking-wider text-stone-500 truncate">{dayLabel(date)}</div>
        <div className="flex gap-2.5 shrink-0 text-xs uppercase tracking-wider text-stone-500 tabular-nums">
          {[["Live", count(2), STATUS_INK[2]], ["Later", count(1), STATUS_INK[1]], ["Final", count(3), STATUS_INK[3]]].map(([label, n, cls]) => (
            <span key={label}><span className={`font-black ${n ? cls : "text-stone-300"}`}>{n}</span> {label}</span>
          ))}
        </div>
      </div>
      {games.length === 0
        ? <div className="mt-1 text-sm font-bold text-stone-900 text-center">No games today</div>
        : (
          // Two halves, filled left-right then top-bottom; each line's @ sits
          // on its half's center line.
          <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm font-bold tabular-nums">
            {games.map((g) => {
              const ink = STATUS_INK[g.gameStatus] || "text-stone-900";
              const scored = g.gameStatus !== 1;
              return (
                <button
                  key={g.gameId}
                  type="button"
                  onClick={() => document.getElementById(gameAnchor(g))?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })}
                  className={`grid grid-cols-[1fr_auto_1fr] gap-x-1.5 font-bold hover:opacity-70 ${ink}`}
                >
                  <span className="text-right whitespace-nowrap">{g.away.tri}{scored && ` ${g.away.score}`}</span>
                  <span>@</span>
                  <span className="text-left whitespace-nowrap">{scored && `${g.home.score} `}{g.home.tri}</span>
                </button>
              );
            })}
          </div>
        )}
    </div>
  );
}

export function LiveView({ onData, focus, onFocusHandled }) {
  const { lgaFor } = useVAMode();
  const [data, setData] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [syncedAt, setSyncedAt] = useState(null);
  const [syncError, setSyncError] = useState(null);

  const sync = useCallback(async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch("/api/live", { cache: "no-store" });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d) throw new Error(d?.errors?.join("; ") || `Live feed ${res.status}`);
      setData(d);
      setSyncedAt(new Date(d.fetchedAt || Date.now()));
    } catch (e) {
      setSyncError(e.message || "Sync failed");
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => { sync(); }, [sync]);

  const games = data?.games || [];
  const live = games.filter((g) => g.gameStatus === 2);
  const upcoming = games.filter((g) => g.gameStatus === 1);
  const finals = games.filter((g) => g.gameStatus === 3);
  const anyLive = live.length > 0;
  // Nothing on and the day done (or not begun): the next slate and the last.
  const upNext = data?.mode === "upnext";

  useEffect(() => { if (data) onData?.(data); }, [data, onData]);

  // About Last Night's player: his game among the finished ones on show, or,
  // when the tab has moved on to another night, nothing to open.
  const focusSlate = upNext ? data?.prev : data && { date: data.date, games };
  const focusGame = focus && focusSlate?.date === focus.date
    ? focusSlate.games.find((g) => g.gameStatus !== 1 && (g.away.tri === focus.team || g.home.tri === focus.team))
    : null;
  useEffect(() => {
    if (focus && data && !focusGame) onFocusHandled?.();
  }, [focus, data, focusGame, onFocusHandled]);
  // A tapped team's season so far, loaded the first time a card is tapped.
  const [picked, setPicked] = useState(false);
  const context = useSeasonContext({
    enabled: picked, season: seasonOf(), lga: data ? lgaFor(data.baselineSeason, "rs") : null,
  });
  // The injury report, with it: read when a card is first tapped and again
  // every INJURY_POLL, so a card left open follows a late scratch.
  const [injuries, setInjuries] = useState(null);
  useEffect(() => {
    if (!picked) return;
    let cancelled = false;
    const load = () => fetch("/api/injuries")
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setInjuries(d?.asOf ? d : { asOf: new Date().toISOString(), players: null }); })
      .catch(() => { if (!cancelled) setInjuries((cur) => cur || { asOf: new Date().toISOString(), players: null }); });
    load();
    const id = setInterval(load, INJURY_POLL);
    return () => { cancelled = true; clearInterval(id); };
  }, [picked]);
  // The rest of the season's days, read once NBA Today first shows, to page
  // on past the live feed's next few.
  const [schedule, setSchedule] = useState(null);
  useEffect(() => {
    if (!upNext || schedule) return;
    fetch("/api/schedule").then((r) => r.json()).then((d) => setSchedule(d?.slates || []))
      .catch(() => setSchedule([]));
  }, [upNext, schedule]);
  const days = useMemo(() => {
    if (!upNext) return [];
    const ahead = data.ahead?.length ? data.ahead : data.next ? [data.next] : [];
    return seasonAhead(ahead, schedule || [], [...ahead, ...(data.prev ? [data.prev] : [])]);
  }, [upNext, data, schedule]);
  const upcomingList = (list) => (
    <UpcomingList games={list} lga={data ? lgaFor(data.baselineSeason, "rs") : null}
      context={context} injuries={injuries} onTeamPick={() => setPicked(true)} />
  );
  const gameCard = (g) => (
    <GameCard key={g.gameId} g={g} lgaFor={lgaFor} baselineSeason={data.baselineSeason}
      focus={g === focusGame ? focus : null} onFocusHandled={onFocusHandled}
      onTeamPick={() => setPicked(true)} injuries={injuries}
      context={g.kind === "regular" && g.gameDateTimeUTC ? (tri) => context(tri, etDate(g.gameDateTimeUTC)) : undefined} />
  );

  useEffect(() => {
    const id = setInterval(sync, anyLive ? LIVE_POLL : IDLE_POLL);
    // A phone that slept through a quarter catches up when it wakes.
    const onVisible = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [anyLive, sync]);

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="text-[10px] uppercase tracking-widest text-stone-400 leading-tight">
          {syncedAt ? (<>Live synced <span className="text-stone-600">{syncedAt.toLocaleTimeString()}</span></>) : syncing ? "Syncing…" : "Not synced yet"}
          {syncError && <div className="text-red-600 normal-case mt-0.5 tracking-normal">{syncError}</div>}
        </div>
        <button onClick={sync} disabled={syncing} className="shrink-0 text-[10px] uppercase tracking-widest text-stone-600 border border-stone-400 px-2 py-1.5 bg-white hover:bg-stone-50 disabled:opacity-50">
          {syncing ? "Syncing…" : "↻ Sync"}
        </button>
      </div>

      {data && !upNext && <SlateSummary date={data.date} games={games} />}

      {upNext && (
        <>
          <div className="mb-6">
            {days.length ? (
              <UpcomingDays slates={days} list={upcomingList} />
            ) : (
              <>
                <SectionHeader title="Up Next" count={0} />
                <div className="py-4 text-center text-[11px] text-stone-500 border border-dashed border-stone-300 bg-white">Nothing on the schedule this week.</div>
              </>
            )}
          </div>
          {data.prev && (
            <div className="mb-6">
              <SectionHeader title={slateTitle(data.prev.date)} count={data.prev.games.length} />
              {data.prev.games.map(gameCard)}
            </div>
          )}
        </>
      )}

      {data && !upNext && !anyLive && (
        <div className="mb-6 py-4 text-center text-[11px] text-stone-500 border border-dashed border-stone-300 bg-white">
          {upcoming.length
            ? <>No games on right now. Next tip: <span className="font-semibold text-stone-700">{upcomingTip(upcoming[0])}</span></>
            : games.length ? "Tonight's games are done." : "Nothing on the schedule today."}
        </div>
      )}

      {anyLive && (
        <div className="mb-6">
          <SectionHeader title="Live Now" count={live.length} live />
          {live.map(gameCard)}
        </div>
      )}

      {!upNext && upcoming.length > 0 && (
        <>
          <SectionHeader title="Later Today" count={upcoming.length} />
          {upcomingList(upcoming)}
        </>
      )}

      {!upNext && finals.length > 0 && (
        <div className="mb-6">
          <SectionHeader title="Final" count={finals.length} />
          {finals.map(gameCard)}
        </div>
      )}

      {data && (upNext ? data.prev?.games.length : games.length) > 0 && (
        <div className="text-[10px] text-stone-400 italic text-center">
          VA vs the {data.baselineSeason} baseline{data.baselineSeason !== data.season ? " (this season’s isn’t set yet)" : ""}. Tap a game for its box score, a player for his VA breakdown.
        </div>
      )}
    </div>
  );
}

function upcomingTip(g) {
  const d = g.gameDateTimeUTC ? new Date(g.gameDateTimeUTC) : null;
  const time = d && g.gameStatusText !== "TBD" ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "TBD";
  return `${g.away.tri} @ ${g.home.tri}, ${time}`;
}
