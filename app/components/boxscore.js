"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { TEAMS } from "../teams";
import { LGA, valueAddByCategory, valueAddParts } from "../scoring";
import { VABreakdown } from "./va-breakdown";
import { GameVideo, PinnedVideo, isGameVideo, PlayerClips, PlayerVideos, useGameClips, useGameVideos } from "./game-clips";
import { fmtNum, normalizeName, ownerBadge, teamColor, teamInk, trimFixed, withAlpha } from "../lib/format";
import { getSortedPlayers } from "../lib/players";
import { gameLeader } from "../lib/leader";
import { PlayerHeader, usePlayerNav } from "../lib/player-nav";
import { scrollBehavior } from "../lib/motion";
import { etDate } from "../lib/regular-season-games";


// A shooting category's columns in the box: its makes and attempts off a
// player's line, and its VA key in scoring.js valueAddByCategory.
export const SHOT_CATS = {
  "2P": { made: (p) => (p.fgm || 0) - (p.tpm || 0), att: (p) => (p.fga || 0) - (p.tpa || 0), va: "2-Pointers" },
  "3P": { made: (p) => p.tpm || 0, att: (p) => p.tpa || 0, va: "3-Pointers" },
  FT: { made: (p) => p.ftm || 0, att: (p) => p.fta || 0, va: "Free Throws" },
};

// Wider than a phone held upright, the row adds the boards' other columns:
// efficiency (EFF, the three shooting categories' VA), steals and blocks.
// Counts print whole in a game's box and to a tenth in a season's
// per-game line (the pregame card's).
// `outlined` lists teams whose badge goes white with a team-color outline
// instead of the solid fill, matching a trailing side's score card.
// With `cat` (a SHOT_CATS key) the row reads that category instead — makes,
// attempts, percentage and its VA (`p.catVA`) — over a light bar of that VA
// against `maxAbs`, as the leaderboards draw theirs. A per-game row hands
// its card its `totals`, the card dividing by `gp` itself, its labels on
// the per-game / per-36 switch.
export function PlayerRow({ p, rowKey, isExpanded, onToggle, dimTeam, outlined, lga = LGA, teams = TEAMS, gameNumber, onPrev, onNext, useTeamColor, singleGame, cat, maxAbs, seasonSoFar, onOpenPlayer, clips, videos }) {
  const teamInfo = teams[p.team];
  const owner = teamInfo?.owner;
  const isDim = p.team === dimTeam;
  const badgeUseTeam = !isDim && !owner;
  const badgeClass = isDim
    ? "bg-white text-stone-500 border border-stone-200"
    : owner ? ownerBadge(owner) : "border";
  const tc = badgeUseTeam ? teamColor(p.team) : null;
  // Solid team color with white ink: a pale wash of the color reads too alike
  // between two red (or two blue) teams, a full fill tells them apart.
  const badgeStyle = !badgeUseTeam ? undefined
    : outlined?.includes(p.team) ? { backgroundColor: "#fff", color: teamInk(p.team), borderColor: tc }
    : { backgroundColor: tc, color: "#fff", borderColor: tc };
  const c = cat && SHOT_CATS[cat];
  const v = c ? p.catVA : p.va;
  const eff = c ? null : valueAddParts(p, lga).efficiency;
  return (
    <div className="border-b border-stone-100 last:border-0" data-row-key={rowKey}>
      <div className="relative overflow-hidden">
      {c && (
        <div
          className="absolute inset-y-0 left-0 pointer-events-none"
          style={{ width: `${(Math.abs(v) / (maxAbs || 1)) * 100}%`, backgroundColor: v >= 0 ? withAlpha(teamColor(p.team), 0.16) : withAlpha("#dc2626", 0.10) }}
          aria-hidden
        />
      )}
      <button
        onClick={onToggle}
        className={`relative w-full flex items-center gap-2 text-[10px] py-1 text-left ${isExpanded ? "bg-stone-100" : ""} ${p.faded && !isExpanded ? "opacity-60" : ""}`}
      >
        <span style={badgeStyle} className={`w-10 text-[9px] font-bold uppercase tracking-wider px-1 py-0.5 text-center ${badgeClass}`}>
          {p.team}
        </span>
        {/* Armed (the Player header, tapped first), the name crosses over to
            Explore's By Player; unarmed the tap falls through to the row and
            opens the card, as it always has. */}
        <span
          onClick={onOpenPlayer ? (e) => { e.stopPropagation(); onOpenPlayer(p); } : undefined}
          aria-label={onOpenPlayer ? `Open ${p.name} in By Player` : undefined}
          className={`flex-1 truncate ${onOpenPlayer ? "font-semibold text-stone-900" : p.starter ? "font-semibold text-stone-800" : "text-stone-600"}`}
        >
          <span className="text-stone-400 mr-1">{isExpanded ? "▾" : "▸"}</span>
          <span className={onOpenPlayer ? "underline decoration-dotted" : ""}>{p.name}</span>
          {onOpenPlayer && <span className="text-[8px] ml-0.5" aria-hidden>›</span>}
        </span>
        {c ? (
          <>
            <span className="tabular-nums font-bold text-stone-900 w-6 text-right">{trimFixed(c.made(p), 1)}</span>
            <span className="tabular-nums text-stone-600 w-7 text-right">{trimFixed(c.att(p), 1)}</span>
            <span className="tabular-nums text-stone-600 w-10 text-right">{c.att(p) ? `${trimFixed(100 * c.made(p) / c.att(p), 1)}%` : "–"}</span>
          </>
        ) : (
          <>
            <span className="tabular-nums text-stone-500 w-7 text-right">{Math.round(p.mp)}</span>
            <span className="tabular-nums font-bold text-stone-900 w-6 text-right">{trimFixed(p.pts, 1)}</span>
            <span className={`hidden sm:block tabular-nums w-9 text-right ${eff < 0 ? "text-red-600" : "text-stone-600"}`}>{fmtNum(eff, 1)}</span>
            <span className="tabular-nums text-stone-600 w-5 sm:w-7 text-right">{trimFixed(p.reb, 1)}</span>
            <span className="tabular-nums text-stone-600 w-5 sm:w-7 text-right">{trimFixed(p.ast, 1)}</span>
            <span className="hidden sm:block tabular-nums text-stone-600 w-7 text-right">{trimFixed(p.stl || 0, 1)}</span>
            <span className="hidden sm:block tabular-nums text-stone-600 w-7 text-right">{trimFixed(p.blk || 0, 1)}</span>
          </>
        )}
        <span className={`tabular-nums w-8 text-right font-semibold ${v < 0 ? "text-red-600" : v > 0 ? "text-stone-900" : "text-stone-400"}`}>
          {c ? trimFixed(v, 1) : fmtNum(v, 1)}
        </span>
      </button>
      </div>
      {/* A per-game row's card is his season's, even in a game's box (a
          final's Out). A game's own card is always the full By Category
          list, with no Basic toggle. */}
      {isExpanded && <VABreakdown p={p.totals || p} rates={!!p.totals} lga={lga} teams={teams} gameNumber={p.totals ? undefined : gameNumber} onPrev={onPrev} onNext={onNext} useTeamColor={useTeamColor} singleGame={singleGame && !p.totals} fullList={!p.totals} seasonSoFar={seasonSoFar} />}
      {isExpanded && !p.totals && <PlayerVideos desk={videos} name={p.name} />}
      {isExpanded && !p.totals && <PlayerClips clips={clips} name={p.name} />}
    </div>
  );
}


// `gameNumberFor` (a tricode → number), when given, numbers each player's
// card by his own team's game instead of the one `gameNumber`.
export const rowKeyOf = (p, i) => `${p.team}-${p.name}-${i}`;

// `cat` (a SHOT_CATS key) shows that category's columns, rows carrying
// their `catVA`. `seasonSoFar` ({ scope, season }) hands each player's card
// his season to date (see VABreakdown). `clips` are the game's ESPN clips
// (useGameClips) and `videos` the banner's videoDesk of NBA videos, each
// player's listed under his card.
export function BoxscoreTable({ rows: rowsIn, sections, expandedKey, setExpandedKey, dimTeam, outlined, partitionOnCourt, lga = LGA, teams = TEAMS, gameNumber, gameNumberFor, useTeamColor, singleGame, cat, seasonSoFar, clips, videos }) {
  const rows = sections ? sections.flatMap((s) => s.rows) : rowsIn;
  const maxAbs = cat ? Math.max(...rows.map((p) => Math.abs(p.catVA || 0)), 0.5) : null;
  // Arming step for the cross-over into By Player: tap the Player header
  // first, then a name — a bare row tap should never leave the box score.
  const goToPlayer = usePlayerNav();
  const [nameArmed, setNameArmed] = useState(false);
  const openPlayer = nameArmed && goToPlayer ? (p) => {
    setNameArmed(false);
    goToPlayer({ name: p.name, slug: p.slug || null, season: seasonSoFar?.season || null, scope: seasonSoFar?.scope || null });
  } : undefined;
  // Build a row plus prev/next callbacks that navigate within the same
  // array (partition-aware: nav stays within On Court / Bench).
  const buildRow = (arr) => (p, i) => {
    const rowKey = p.rowKey || rowKeyOf(p, i);
    const prev = arr[i - 1];
    const next = arr[i + 1];
    const prevKey = prev ? prev.rowKey || rowKeyOf(prev, i - 1) : null;
    const nextKey = next ? next.rowKey || rowKeyOf(next, i + 1) : null;
    return (
      <PlayerRow
        key={rowKey}
        rowKey={rowKey}
        p={p}
        isExpanded={expandedKey === rowKey}
        onToggle={() => setExpandedKey(expandedKey === rowKey ? null : rowKey)}
        dimTeam={dimTeam}
        outlined={outlined}
        lga={lga}
        teams={teams}
        gameNumber={gameNumberFor?.(p.team) ?? gameNumber}
        useTeamColor={useTeamColor}
        singleGame={singleGame}
        cat={cat}
        maxAbs={maxAbs}
        seasonSoFar={seasonSoFar}
        clips={clips}
        videos={videos}
        onOpenPlayer={openPlayer}
        onPrev={prevKey ? () => setExpandedKey(prevKey) : undefined}
        onNext={nextKey ? () => setExpandedKey(nextKey) : undefined}
      />
    );
  };

  const header = (
    <div className="flex items-center gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 border-b border-stone-200">
      <span className="w-10">Team</span>
      <PlayerHeader armed={nameArmed} onArm={() => setNameArmed((v) => !v)} className="flex-1" />
      {cat ? (
        <>
          <span className="w-6 text-right">{cat}</span>
          <span className="w-7 text-right">{cat}A</span>
          <span className="w-10 text-right">{cat}%</span>
          <span className="w-8 text-right">{cat} VA</span>
        </>
      ) : (
        <>
          <span className="w-7 text-right">MIN</span>
          <span className="w-6 text-right">PTS</span>
          <span className="hidden sm:block w-9 text-right">EFF</span>
          <span className="w-5 sm:w-7 text-right">REB</span>
          <span className="w-5 sm:w-7 text-right">AST</span>
          <span className="hidden sm:block w-7 text-right">STL</span>
          <span className="hidden sm:block w-7 text-right">BLK</span>
          <span className="w-8 text-right">VA</span>
        </>
      )}
    </div>
  );

  // ESPN's box carries no on-court flags; without any, a live box would
  // read as all bench.
  if (partitionOnCourt && rows.some((p) => p.oncourt)) {
    const onCourt = rows.filter((p) => p.oncourt);
    const bench = rows.filter((p) => !p.oncourt);
    return (
      <div>
        {header}
        {onCourt.length > 0 && (
          <>
            <div className="text-[9px] uppercase tracking-widest text-red-600 font-semibold pt-1.5 pb-0.5 flex items-center gap-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
              On Court
            </div>
            {onCourt.map(buildRow(onCourt))}
          </>
        )}
        {bench.length > 0 && (
          <>
            <div className="text-[9px] uppercase tracking-widest text-stone-500 pt-2 pb-0.5">Bench</div>
            {bench.map(buildRow(bench))}
          </>
        )}
      </div>
    );
  }

  // Named groups (the pregame card's In and Out, a final's Out under its
  // box), each { label, rows, note }, each its own table: the label, then
  // the column header, then its rows, so a group read on its own still says
  // what each column is. `note` sits beside the label, small; a group
  // without a label has no heading.
  if (sections) {
    return (
      <div>
        {sections.filter((s) => s.rows.length > 0).map((s, i) => (
          <div key={s.label || i}>
            {s.label && <div className={`text-[9px] uppercase tracking-widest font-semibold pb-1 flex items-baseline justify-between gap-2 ${i ? "pt-3" : "pt-0.5"} ${s.tone || "text-stone-500"}`}>
              <span>{s.label}</span>
              {s.note && <span className="font-normal normal-case tracking-normal text-stone-400 truncate">{s.note}</span>}
            </div>}
            {header}
            {s.rows.map(buildRow(s.rows))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div>
      {header}
      {rows.map(buildRow(rows))}
    </div>
  );
}


// How long to wait before asking again for a live box that trails the
// scoreboard (see GameBanner's loadBox): one entry per retry.
const BOX_CATCHUP = [3000, 5000, 8000, 12000, 15000];

// True when either team's players' points in `box` add up to less than that
// team's score on the scoreboard — the box is from an earlier moment.
export function boxBehind(box, score) {
  const pts = (side) => (box?.[side]?.players || []).reduce((n, p) => n + (Number(p.pts) || 0), 0);
  return pts("home") < (score.home || 0) || pts("away") < (score.away || 0);
}

// A live game as of its box score: the score is what the players' points
// add up to, and the period and clock are the box's own where the feed
// carries them (the NBA's does; ESPN's doesn't). The scoreboard and box feeds
// update on their own schedules, so a card that showed the scoreboard's score
// over the box's players could disagree with itself; reading both from the
// box keeps them one moment. Anything but a live game with its box loaded
// comes back as it was.
export function syncedGame(g, box) {
  if (!g || g.gameStatus !== 2 || !box || box.gameId == null || String(box.gameId) !== String(g.gameId)) return g;
  const sides = [box.home, box.away];
  if (!sides.every((s) => s && Array.isArray(s.players))) return g;
  const pts = (tri) => {
    const s = sides.find((x) => x.tri === tri);
    return s ? s.players.reduce((n, p) => n + (Number(p.pts) || 0), 0) : null;
  };
  const h = pts(g.home.tri), a = pts(g.away.tri);
  if (h == null || a == null) return g;
  const clock = box.gameStatus === 2 && box.period ? { period: box.period, gameClock: box.gameClock || "", gameStatusText: box.status || g.gameStatusText } : null;
  return { ...g, ...clock, home: { ...g.home, score: h }, away: { ...g.away, score: a } };
}

// `boxSrc: "espn"` sends the box-score request straight to ESPN, for games
// whose id is an ESPN event id (the live NBA CDN only 404s on those).
// `boxLoader`, when given, is asked first and resolves to the box score or
// null — a baked regular-season game opens from its static file that way,
// and only a game the bake doesn't hold goes to /api/boxscore.
// `teamFilter` (a tricode) swaps the top five and the full box for that
// team's whole box; tapping the header then calls `onTeamClear` instead of
// opening the full box. `onBox` hears each box as it loads. `singleGame`
// shows player cards as one game's (see VABreakdown), numbered by
// `gameNumberFor`. `focusPlayer`, a name on the `teamFilter` team, opens
// that player's card once the box loads, scrolls to it (unless
// `focusScroll` is false), then calls
// `onFocusHandled`; a new `focusToken` (the focus object) does it again for
// the same player. `teamCat` (a SHOT_CATS key) sorts the `teamFilter`
// team's box by that category's VA and shows its columns. `seasonSoFar`
// passes through to the player cards (BoxscoreTable). `teamOut` are the
// `teamFilter` team's players who sat the game out (a live game's: who are
// ruled out of it), as season per-game rows
// (each with his `rowKey`): they go under its box, headed Out, as on the
// pregame card.
export function LiveGameBanner(props) {
  // Nothing to show without a game. Decided out here, before any hook runs:
  // the banner's hooks sit either side of where this check used to be, and a
  // game arriving (or leaving) on a mounted banner would have changed how
  // many of them ran — which React answers by throwing.
  if (!props.liveGame) return null;
  return <GameBanner {...props} />;
}

function GameBanner({ teamOut, liveGame, gameLabel, dimTeam, staticBox, lga = LGA, teams = TEAMS, useTeamColor, boxSrc, boxLoader, hideScore, teamFilter, onTeamClear, onBox, singleGame, gameNumberFor, focusPlayer, focusScroll = true, focusToken = null, onFocusHandled, finalTop5, teamCat, seasonSoFar, openToken = null, openPlayer = null }) {
  const gameNumber = gameLabel ? Number((gameLabel.match(/\d+/) || [])[0]) || null : null;
  const [expanded, setExpanded] = useState(false);
  const [expandedPlayer, setExpandedPlayer] = useState(null);
  const [box, setBox] = useState(staticBox || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Read through a ref: callers pass an inline arrow, and a loader that
  // changes every render must not re-trigger the load effect below.
  const boxLoaderRef = useRef(boxLoader);
  boxLoaderRef.current = boxLoader;
  const onBoxRef = useRef(onBox);
  onBoxRef.current = onBox;
  useEffect(() => { onBoxRef.current?.(box); }, [box]);

  const isLive = liveGame?.gameStatus === 2;
  const isFinal = liveGame?.gameStatus === 3;
  const clips = useGameClips(liveGame, !!expandedPlayer);
  const videos = useGameVideos(liveGame, expanded || !!teamFilter || !!expandedPlayer);
  // The video playing, { video, from }: it pins to the top of the screen
  // (PinnedVideo). The game's own opens the full box to scroll beneath it; a
  // player's comes up with his card.
  const [playing, setPlaying] = useState(null);
  const boxStartRef = useRef(null);
  const videoDesk = {
    list: videos,
    openId: playing?.video.id ?? null,
    toggle: (video, from) => {
      if (playing?.video.id === video.id) { setPlaying(null); return; }
      setPlaying({ video, from });
      if (isGameVideo(video, liveGame)) setExpanded(true);
    },
  };

  // A live box follows the scoreboard, not a timer of its own: whatever
  // moves the score, clock, period or status (the parent's poll) reloads
  // the box, so the player lines never sit on an older moment than the
  // score above them. The key also rides on the request URL, so the edge
  // cache can't answer a newer scoreboard with a box it cached earlier.
  const syncKey = isLive
    ? [liveGame.gameStatus, liveGame.gameStatusText, liveGame.period, liveGame.gameClock, liveGame.home?.score, liveGame.away?.score].join("|")
    : null;
  const bannerScore = isLive ? { home: liveGame.home?.score ?? 0, away: liveGame.away?.score ?? 0 } : null;
  const bannerScoreRef = useRef(bannerScore);
  bannerScoreRef.current = bannerScore;
  // Only the newest request may land: a slow answer for an older key must
  // not overwrite a box already loaded for a newer one.
  const loadSeq = useRef(0);
  const retryTimer = useRef(null);
  useEffect(() => () => clearTimeout(retryTimer.current), []);

  const loadBox = useCallback(async (key = "", attempt = 0) => {
    if (!liveGame?.gameId) return;
    const seq = ++loadSeq.current;
    clearTimeout(retryTimer.current);
    if (attempt === 0) setLoading(true);
    setError(null);
    try {
      const baked = boxLoaderRef.current ? await boxLoaderRef.current().catch(() => null) : null;
      if (seq !== loadSeq.current) return;
      if (baked) {
        setBox(baked);
        return;
      }
      const dq = liveGame.gameCode ? `&date=${liveGame.gameCode}` : "";
      const sq = boxSrc ? `&src=${boxSrc}` : "";
      const lq = liveGame.gameStatus === 2 ? `&live=1&v=${encodeURIComponent(key)}${attempt ? `&r=${attempt}` : ""}` : "";
      const res = await fetch(`/api/boxscore?gameId=${liveGame.gameId}${dq}${sq}${lq}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`${res.status}`);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      if (seq !== loadSeq.current) return;
      setBox(data);
      // The box feed can trail the scoreboard by a few seconds. If its
      // players' points still add up to less than the score on the banner,
      // ask again shortly (a fresh URL each time, past the edge cache).
      const want = bannerScoreRef.current;
      if (want && attempt < BOX_CATCHUP.length && boxBehind(data, want)) {
        retryTimer.current = setTimeout(() => loadBox(key, attempt + 1), BOX_CATCHUP[attempt]);
      }
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(e.message || "Load failed");
    } finally {
      if (seq === loadSeq.current && attempt === 0) setLoading(false);
    }
  }, [liveGame?.gameId, liveGame?.gameCode, liveGame?.gameStatus, boxSrc]);

  useEffect(() => {
    if (staticBox || !liveGame?.gameId) return; // historical box is supplied inline
    if (isLive) {
      loadBox(syncKey);
      return;
    }
    if (isFinal && (expanded || teamFilter || finalTop5)) {
      loadBox();
    }
  }, [staticBox, liveGame?.gameId, isLive, isFinal, syncKey, expanded, teamFilter, finalTop5, loadBox]);

  // The score and clock shown are the box's moment (syncedGame), so they
  // always agree with the player lines under them.
  const shownGame = useMemo(() => syncedGame(liveGame, box), [liveGame, box]);
  const { home, away, gameStatus, gameStatusText, gameId, gameDateTimeUTC, period, gameClock } = shownGame;
  const canExpand = !!gameId && (isLive || isFinal);

  const formatPeriod = (p) => {
    if (!p || p < 1) return "";
    if (p <= 4) return `Q${p}`;
    if (p === 5) return "OT";
    return `OT${p - 4}`;
  };

  const formatClock = (iso) => {
    if (!iso) return "";
    const m = iso.match(/PT(\d+)M([\d.]+)S/);
    if (!m) return "";
    const mins = parseInt(m[1], 10);
    const secs = Math.floor(parseFloat(m[2]));
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  // Between periods the clock reads 0:00, so the feed's own words
  // ("Half", "End of Q3") say it better.
  const breakText = isLive && /^(half|end)/i.test(gameStatusText || "") ? gameStatusText : null;
  const liveLabel = isLive
    ? breakText || [formatPeriod(period), formatClock(gameClock)].filter(Boolean).join(" ")
    : null;

  let displayStatus = gameStatusText;
  if (gameStatus === 1 && gameDateTimeUTC) {
    const d = new Date(gameDateTimeUTC);
    const isTbd = gameStatusText === "TBD";
    const now = new Date();

    if (isTbd) {
      // A TBD game has no tip time, only its league (Eastern) date. Read
      // that date in Eastern time proper — a fixed UTC−4 is an hour off from
      // November to March, when the East is on standard time.
      const [, em, ed] = etDate(gameDateTimeUTC).split("-").map(Number);
      const sameDay = etDate(gameDateTimeUTC) === etDate(now.toISOString());
      displayStatus = sameDay ? "Today" : `${em}/${ed}`;
    } else {
      const sameDay = d.getFullYear() === now.getFullYear() &&
                      d.getMonth() === now.getMonth() &&
                      d.getDate() === now.getDate();
      if (sameDay) {
        const timeStr = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        displayStatus = `Today ${timeStr}`;
      } else {
        displayStatus = `${d.getMonth() + 1}/${d.getDate()}`;
      }
    }
  }

  let finalClasses = "bg-stone-100 border-stone-300";
  let finalStyle = undefined;
  if (isFinal && home.score !== away.score) {
    const winnerTri = home.score > away.score ? home.tri : away.tri;
    const winnerOwner = teams[winnerTri]?.owner;
    if (winnerOwner === "Spencer") finalClasses = "bg-amber-50 border-amber-400";
    else if (winnerOwner === "Trey") finalClasses = "bg-teal-50 border-teal-400";
    else {
      // No owner context (Explore): tint with the winner's team color.
      const tc = teamColor(winnerTri);
      finalClasses = "border";
      finalStyle = { backgroundColor: withAlpha(tc, 0.08), borderColor: withAlpha(tc, 0.5) };
    }
  }

  // Like the score cards: only the leader's badge is filled in (a tie keeps
  // whoever led last, else home); the other side's is outlined.
  const ahead = gameLeader(shownGame);
  const outlined = [home.tri, away.tri].filter((t) => t !== ahead);

  const sortedPlayers = useMemo(() => getSortedPlayers(box, lga), [box, lga]);
  // A final's top five only counts real minutes (short stints can post
  // outsized VA); a live game keeps everyone, since early on nobody has 12.
  const top5 = (isFinal ? sortedPlayers.filter((p) => p.mp > 12) : sortedPlayers).slice(0, 5);
  const teamPlayers = useMemo(() => {
    if (!teamFilter) return null;
    const own = sortedPlayers.filter((p) => p.team === teamFilter);
    const c = teamCat && SHOT_CATS[teamCat];
    if (!c) return own;
    return own.map((p) => ({ ...p, catVA: valueAddByCategory(p, lga)[c.va] }))
      .sort((a, b) => b.catVA - a.catVA || c.att(b) - c.att(a));
  }, [sortedPlayers, teamFilter, teamCat, lga]);

  const rootRef = useRef(null);
  const scrollTo = useRef(null);
  // Bumped by each focus that scrolls, so the scroll runs again even when the
  // player's card is already the one open (a second tap on the same game).
  const [scrollTick, setScrollTick] = useState(0);
  // `openToken` (a playoff game's label tapped on Explore's board): open the
  // full box and bring the game to the top of the screen. A new token each
  // tap, so tapping the same game again scrolls back to it.
  // The box loads after the tap and grows the page, so the scroll runs again
  // once it's in.
  // With `openPlayer` (the name whose breakdown the tap came from), that
  // player's card opens in the full box and scrolls up in place of the game.
  const openScroll = useRef(false);
  const openName = useRef(null);
  const openPlayerCard = (players) => {
    const name = openName.current;
    if (!name) return false;
    openName.current = null;
    const i = players.findIndex((p) => normalizeName(p.name) === normalizeName(name));
    if (i < 0) return false;
    const key = rowKeyOf(players[i], i);
    setExpandedPlayer(key);
    scrollTo.current = key;
    setScrollTick((t) => t + 1);
    return true;
  };
  useEffect(() => {
    if (openToken == null) return;
    setExpanded(true);
    openName.current = openPlayer;
    if (box) {
      if (openPlayerCard(sortedPlayers)) return;
    } else openScroll.current = true;
    rootRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [openToken]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!box || !openScroll.current) return;
    openScroll.current = false;
    if (openPlayerCard(sortedPlayers)) return;
    rootRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [box]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focusPlayer || !box || !teamPlayers) return;
    const i = teamPlayers.findIndex((p) => normalizeName(p.name) === normalizeName(focusPlayer));
    if (i >= 0) {
      const key = rowKeyOf(teamPlayers[i], i);
      setExpandedPlayer(key);
      if (focusScroll) {
        scrollTo.current = key;
        setScrollTick((t) => t + 1);
      }
    }
    onFocusHandled?.();
  }, [focusPlayer, focusScroll, focusToken, box, teamPlayers, onFocusHandled]);
  useEffect(() => {
    if (!expandedPlayer || scrollTo.current !== expandedPlayer) return;
    scrollTo.current = null;
    rootRef.current?.querySelector(`[data-row-key="${CSS.escape(expandedPlayer)}"]`)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [expandedPlayer, scrollTick]);
  // A live game always leads with its top five; a final only where the
  // caller asks (`finalTop5`: the Live tab, Explore's regular-season days).
  const showTop5 = (isLive || (isFinal && finalTop5)) && top5.length > 0 && !expanded && !teamFilter;
  const showFull = expanded && !teamFilter;

  return (
    <div ref={rootRef} style={isFinal ? finalStyle : undefined} className={`mt-1 scroll-mt-3 border ${isLive ? "bg-red-50 border-red-300" : isFinal ? finalClasses : "bg-stone-50 border-stone-200"}`}>
      <button
        onClick={() => (teamFilter ? onTeamClear?.() : canExpand && setExpanded(!expanded))}
        disabled={!canExpand && !teamFilter}
        className="w-full px-2 py-1 text-[10px] flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1.5">
          {isLive && <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse"></span>}
          <span className={`font-bold uppercase tracking-wider ${isLive ? "text-red-700" : "text-stone-600"}`}>
            {isLive ? (liveLabel || "LIVE") : isFinal ? "FINAL" : (displayStatus || "SOON")}
          </span>
          {gameLabel && (
            <span className="text-[9px] font-semibold uppercase tracking-wider text-stone-500 px-1 py-0.5 bg-white border border-stone-300">
              {gameLabel}
            </span>
          )}
          {(canExpand || teamFilter) && <span className="text-stone-400">{expanded || teamFilter ? "▾" : "▸"}</span>}
        </div>
        {isLive && liveGame.broadcasters && liveGame.broadcasters.length > 0 && (
          <span className="text-[9px] uppercase tracking-wider text-stone-500 truncate text-center flex-1 min-w-0">
            {liveGame.broadcasters.join(", ")}
          </span>
        )}
        {!hideScore && (
          <div className="tabular-nums font-semibold text-stone-700 shrink-0">
            {away.tri} {away.score} — {home.score} {home.tri}
          </div>
        )}
      </button>

      {isFinal && videos.length > 0 && (
        <div className="px-2"><GameVideo desk={videoDesk} game={liveGame} /></div>
      )}
      {playing && (
        <PinnedVideo video={playing.video} game={liveGame} onShut={() => setPlaying(null)}
          onScore={() => rootRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })}
          target={() => playing.from.closest("[data-row-key]") || boxStartRef.current} />
      )}
      <div ref={boxStartRef} aria-hidden />

      {showTop5 && (
        <div className={`px-2 pb-2 border-t ${isLive ? "border-red-200" : "border-stone-200"}`}>
          <div className="text-[9px] uppercase tracking-widest text-stone-500 py-1">Top 5 by Value Added</div>
          <BoxscoreTable rows={top5} expandedKey={expandedPlayer} setExpandedKey={setExpandedPlayer} dimTeam={dimTeam} outlined={outlined} lga={lga} teams={teams} gameNumber={gameNumber} gameNumberFor={gameNumberFor} useTeamColor={useTeamColor} singleGame={singleGame} seasonSoFar={seasonSoFar} clips={clips} videos={videoDesk} />
        </div>
      )}

      {teamFilter && (
        <div className="px-2 pb-2 border-t border-stone-200">
          {loading && !box && <div className="py-2 text-[10px] text-stone-500 italic text-center">Loading stats…</div>}
          {error && <div className="py-2 text-[10px] text-red-600 text-center">{error}</div>}
          {!box && !loading && !error && <div className="py-2 text-[10px] text-stone-500 italic text-center">No box score yet</div>}
          {box && teamPlayers.length > 0 && (
            <div className="mt-2">
              <BoxscoreTable rows={teamPlayers} expandedKey={expandedPlayer} setExpandedKey={setExpandedPlayer} dimTeam={dimTeam} outlined={outlined} lga={lga} teams={teams} gameNumber={gameNumber} gameNumberFor={gameNumberFor} useTeamColor={useTeamColor} singleGame={singleGame} cat={teamCat} seasonSoFar={seasonSoFar} clips={clips} videos={videoDesk}
                sections={teamOut?.length ? [
                  { label: null, rows: teamPlayers },
                  // A final can't tell a scratch from a coach's decision, so
                  // its group reads Out/DNP.
                  { label: isLive ? "Out" : "Out/DNP", rows: teamOut, tone: "text-red-700", note: isLive ? "Ruled out · season per game" : "Season per game" },
                ] : undefined} />
            </div>
          )}
          {box && teamPlayers.length === 0 && (
            <div className="py-2 text-[10px] text-stone-500 italic text-center">No player stats yet</div>
          )}
        </div>
      )}

      {showFull && (
        <div className="px-2 pb-2 border-t border-stone-200">
          {loading && !box && <div className="py-2 text-[10px] text-stone-500 italic text-center">Loading stats…</div>}
          {error && <div className="py-2 text-[10px] text-red-600 text-center">{error}</div>}
          {box && sortedPlayers.length > 0 && (
            <div className="mt-2">
              <BoxscoreTable rows={sortedPlayers} expandedKey={expandedPlayer} setExpandedKey={setExpandedPlayer} dimTeam={dimTeam} outlined={outlined} partitionOnCourt={isLive} lga={lga} teams={teams} gameNumber={gameNumber} gameNumberFor={gameNumberFor} useTeamColor={useTeamColor} singleGame={singleGame} seasonSoFar={seasonSoFar} clips={clips} videos={videoDesk} />
            </div>
          )}
          {box && sortedPlayers.length === 0 && (
            <div className="py-2 text-[10px] text-stone-500 italic text-center">No player stats yet</div>
          )}
        </div>
      )}
    </div>
  );
}
