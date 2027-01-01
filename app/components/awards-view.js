"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { fetchBakedJson } from "../lib/fetch-cache";
import { fmtNum, teamColor, withAlpha } from "../lib/format";
import { Name, TeamChip } from "./player-chips";
import { SortHeads, sortByCol } from "./sort-heads";
import { scrollBehavior } from "../lib/motion";
import { usePlayerArm } from "../lib/player-nav";
import { mipBar } from "../lib/projection-model";

// The Awards tab: one sub-page per award, each a season-by-season board of the
// award's odds, fit on the real winners (scripts/bake-awards.mjs, served by
// /api/awards). A player card's award box opens a sub-page at that player
// (lib/award-nav.js → `focus`).
//
//   MVP      a logit on each season's VA+, fit on every winner
//   MIP      each returning player's actual VA beside the summer-before
//            projection and their best earlier season, ranked by a model on
//            the per-game ratio to the higher of the two
//   ROY      every first-year player, from VA+ and minutes per game
//   All-NBA  each player's chance of a place, from season VA+
//   All-Star the same, from the games before the picks

const STAT_KEYS = ["MIN", "PTS", "REB", "AST", "STL", "BLK", "TOV", "FG%", "3P%", "FT%"];

const pct = (p) => (p == null ? "–" : p >= 0.995 ? ">99%" : p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`);
const num = (x, d = 0) => `${x < 0 ? "−" : ""}${fmtNum(Math.abs(x), d)}`;
const f1 = (x) => (x == null ? "–" : fmtNum(x, 1));
const yy = (s) => `’${s.slice(5)}`;
const shortDate = (s) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
// A player's share of the real vote: blank for none, "<1%" for a stray ballot.
const voteCell = (v) => (!v ? "" : v < 0.005 ? "<1%" : `${Math.round(v * 100)}%`);

const SUBS = [["mvp", "MVP"], ["mip", "MIP"], ["roy", "ROY"], ["allnba", "All-NBA"], ["allstar", "All-Star"]];

export function AwardsView({ onGoToLeaderboard = null, focus = null, onFocusHandled = null }) {
  const [boards, setBoards] = useState({});
  const [error, setError] = useState(null);
  const [sub, setSub] = useState(focus?.award || "mvp");
  // One season across the sub-pages: switching award keeps the year in view.
  const [season, setSeason] = useState(focus?.season || null);
  // A card's Go → lands here: switch to its award; the board opens the player.
  const [target, setTarget] = useState(focus);
  useEffect(() => {
    if (!focus) return;
    setSub(focus.award);
    setSeason(focus.season);
    setTarget(focus);
    onFocusHandled?.();
  }, [focus, onFocusHandled]);

  // Each sub-page's board loads the first time it's opened.
  useEffect(() => {
    if (boards[sub]) return;
    let cancelled = false;
    setError(null);
    fetchBakedJson(`/api/awards?award=${sub}`)
      .then((d) => { if (!cancelled) setBoards((b) => ({ ...b, [sub]: d })); })
      .catch((e) => { if (!cancelled) setError(e.message || "Load failed"); });
    return () => { cancelled = true; };
  }, [sub, boards]);
  const data = boards[sub];

  const subCls = (active) =>
    `text-[10px] font-bold uppercase tracking-wider px-0.5 py-2 border whitespace-nowrap ${active ? "bg-stone-900 text-white border-stone-900" : "bg-white text-stone-600 border-stone-300 hover:bg-stone-50"}`;
  const mine = target?.award === sub ? target : null;
  return (
    <div>
      <div className="mb-3 grid grid-cols-5 gap-1" role="tablist" aria-label="Award">
        {SUBS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={sub === k} onClick={() => setSub(k)} className={subCls(sub === k)}>{label}</button>
        ))}
      </div>
      {error ? <div className="text-[10px] text-red-600 py-4 text-center px-2 break-words">Couldn’t load the awards — {error}</div>
        : !data ? <div className="text-[10px] text-stone-500 italic py-4 text-center">Loading awards…</div>
        : sub === "mip" ? <MipBoard data={data} season={season} onSeason={setSeason} focus={mine} onGo={onGoToLeaderboard} />
        : <PickBoard key={sub} award={sub} data={data} season={season} onSeason={setSeason} focus={mine} onGo={onGoToLeaderboard} />}
    </div>
  );
}

// Opens and scrolls to a card's player once their row is on screen.
function useFocusRow(focus, slugs, open) {
  const done = useRef(null);
  const key = slugs.join(",");
  useEffect(() => {
    if (!focus || done.current === focus || !slugs.includes(focus.slug)) return;
    done.current = focus;
    open(focus.slug);
    requestAnimationFrame(() => document.getElementById(`award-row-${focus.slug}`)?.scrollIntoView({ block: "center", behavior: scrollBehavior() }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, key]);
}

// The shared season if this board has it, else the nearest end of its range.
function boardSeason(seasons, season) {
  if (!season || seasons.includes(season)) return season || seasons.at(-1);
  return season < seasons[0] ? seasons[0] : seasons.at(-1);
}

function SeasonPicker({ seasons, cur, onPick, children }) {
  const i = seasons.indexOf(cur);
  return (
    <div className="mb-4 p-3 bg-white border border-stone-300">
      <label className="text-[10px] uppercase tracking-widest text-stone-500 block mb-1" htmlFor="award-season">Season</label>
      <div className="flex gap-1.5">
        <button type="button" aria-label="Previous season" disabled={i <= 0} onClick={() => onPick(seasons[i - 1])}
          className="w-9 border border-stone-300 bg-white text-stone-700 disabled:text-stone-300">‹</button>
        <select id="award-season" value={cur} onChange={(e) => onPick(e.target.value)}
          className="flex-1 min-w-0 text-sm font-bold text-stone-900 bg-white border border-stone-300 px-2 py-1.5">
          {[...seasons].reverse().map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <button type="button" aria-label="Next season" disabled={i >= seasons.length - 1} onClick={() => onPick(seasons[i + 1])}
          className="w-9 border border-stone-300 bg-white text-stone-700 disabled:text-stone-300">›</button>
      </div>
      <div className="text-[10px] mt-1.5 text-stone-500 text-center">{children}</div>
    </div>
  );
}

// The column a board is sorted by is the bold one.
const oddsCls = (key) => (key === "odds" ? "font-bold text-stone-900" : "text-stone-700");
const plainCls = (on) => (on ? "font-bold text-stone-900" : "text-stone-500");

const WinnerTag = ({ award }) => (
  <span className="ml-1 shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 border border-amber-400 text-amber-700 bg-amber-50">{award}</span>
);

const MIP_COLS = [
  { key: "odds", label: "MIP%", width: "w-10", title: "Chance of the award", value: (r) => r.mip },
  { key: "vote", label: "Vote", width: "w-7", title: "Share of the vote", value: (r) => r.vote },
  { key: "proj", label: "Proj", width: "w-8 sm:w-11", title: "Preseason projected VA per game", value: (r) => r.projPg },
  { key: "best", label: "Best", width: "w-9 sm:w-11", title: "VA per game in the player's best earlier season", value: (r) => r.bestPg },
  { key: "va", label: "VA", width: "w-8 sm:w-11", title: "VA per game", value: (r) => r.actualPg },
];

function MipBoard({ data, season, onSeason, focus = null, onGo = null }) {
  // Tap Player, then a name, to open that player's season in By Player.
  const arm = usePlayerArm();
  const [open, setOpen] = useState(null);
  const [sortKey, setSortKey] = useState("odds");

  const seasons = useMemo(() => (data ? Object.keys(data.seasons).sort() : []), [data]);
  const cur = boardSeason(seasons, season);
  // Rows arrive as arrays keyed by data.fields.
  const row = useMemo(() => {
    const F = data.fields;
    return (i) => Object.fromEntries(F.map((k, j) => [k, data.rows[i][j]]));
  }, [data]);

  const S = data.seasons[cur];
  const byOdds = S.mip.map(([i, rank]) => ({ ...row(i), rank, i }));
  const list = sortKey === "odds" ? byOdds : sortByCol(byOdds, MIP_COLS, sortKey).map((r, k) => ({ ...r, rank: k + 1 }));
  useFocusRow(focus, list.map((r) => r.slug), (slug) => setOpen(list.find((r) => r.slug === slug)?.i ?? null));
  const max = Math.max(1e-9, ...list.map((r) => r.mip || 0));
  const winSlug = S.winner?.slug;
  const pick = (s) => { onSeason(s); setOpen(null); };
  const bt = data.model.backtest;

  return (
    <div>
      <SeasonPicker seasons={seasons} cur={cur} onPick={pick}>
        {S.winner
          ? <span className="inline-block px-1.5 py-0.5 border border-amber-400 bg-amber-50 text-amber-800">MIP: {S.winner.name} · ranked #{S.winner.mip ?? "–"} of {S.eligible}</span>
          : <span className="italic text-stone-400">{S.players} returning players · before the award existed</span>}
      </SeasonPicker>

      <div className="mb-4 border border-stone-300 bg-white">
        <div className="px-3 pt-2.5 pb-1.5 border-b border-stone-200">
          <div className="subhead">Most Improved · {cur}</div>
          <div className="text-[9px] italic text-stone-400 mt-0.5">VA per game against the preseason projection or the player’s best earlier season, whichever is higher · rookies excluded · {cur >= data.model.ruleSince ? `${data.model.minGames} games (or ruled eligible)` : "two-thirds of the leader’s games"} and above zero to count · tap a column to sort by it, or a player for the preseason line</div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 px-1.5 sm:px-2 border-b border-stone-200">
          <span className="w-5 sm:w-6 text-right">#</span>
          <span className="w-8 sm:w-10">Team</span>
          {arm.header("flex-1")}
          <SortHeads cols={MIP_COLS} sortKey={sortKey} onSort={(k) => { setSortKey(k); setOpen(null); }} />
        </div>
        {list.map((r, k) => (
          <MipRow
            key={r.i} r={r} isWinner={r.slug === winSlug}
            width={(r.mip || 0) / max}
            gap={sortKey === "odds" && k === 25} sortKey={sortKey}
            isOpen={open === r.i} onToggle={arm.rowClick({ name: r.name, slug: r.slug, season: cur, scope: "regular" }, () => setOpen(open === r.i ? null : r.i))}
            nameClass={arm.nameClass({ name: r.name, slug: r.slug })}
            onGo={onGo}
          />
        ))}
      </div>

      <div className="mb-4 p-3 bg-white border border-stone-300">
        <div className="subhead">Against the real award</div>
        <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
          {[["#1", bt.top1], ["Top 5", bt.top5], ["Top 10", bt.top10], ["Median", `#${bt.medianRank}`]].map(([k, v]) => (
            <div key={k} className="border border-stone-200 bg-stone-50 px-1 py-1.5">
              <div className="text-[8px] uppercase tracking-wider text-stone-400">{k}</div>
              <div className="text-sm font-bold tabular-nums text-stone-900">{v}</div>
            </div>
          ))}
        </div>
        <div className="text-[9px] italic text-stone-400 mt-1">Where the real winner ranked, {bt.seasons} seasons, each scored by a model fit on the others.</div>
      </div>

      <MipMethod model={data.model} />
    </div>
  );
}

function MipRow({ r, isWinner, width, gap, sortKey, isOpen, onToggle, onGo, nameClass = "" }) {
  const strong = (k) => (sortKey === k ? "font-bold" : "");
  const tc = teamColor(r.team);
  // The higher of the preseason number and the best season is the bar; the
  // other steps back.
  const bar = mipBar(r.projPg, r.bestPg);
  const barCls = (v) => (v !== bar ? "text-stone-400" : v < 0 ? "text-red-600" : "text-stone-700");
  return (
    <div id={`award-row-${r.slug}`} className={`border-b border-stone-100 last:border-0 ${gap ? "border-t border-dashed border-t-stone-300" : ""}`}>
      <div className={`relative overflow-hidden ${isWinner ? "bg-amber-50" : ""}`}>
        <div className="absolute inset-y-0 left-0 pointer-events-none" style={{ width: `${width * 100}%`, backgroundColor: withAlpha(tc, isOpen ? 0.3 : 0.16) }} aria-hidden />
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          aria-label={`${r.name} — ${isOpen ? "hide" : "show"} preseason and actual lines`}
          onClick={onToggle}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}
          className={`relative w-full flex items-center gap-1.5 sm:gap-2 text-[10px] py-1.5 px-1.5 sm:px-2 cursor-pointer`}
        >
          <span className="w-5 sm:w-6 text-right tabular-nums text-stone-500">{r.rank}</span>
          <TeamChip team={r.team} active={isOpen} />
          <span className="flex-1 min-w-0 flex items-center text-stone-800">
            <span className="text-stone-400 mr-1 shrink-0" aria-hidden>{isOpen ? "▾" : "▸"}</span>
            <Name name={r.name} className={nameClass} />
            {isWinner && <WinnerTag award="MIP" />}
          </span>
          <span className={`w-10 text-right tabular-nums ${oddsCls(sortKey)}`}>{pct(r.mip)}</span>
          <span className={`w-7 text-right tabular-nums ${plainCls(sortKey === "vote")}`}>{voteCell(r.vote)}</span>
          <span className={`w-8 sm:w-11 text-right tabular-nums ${strong("proj")} ${barCls(r.projPg)}`}>{num(r.projPg, 1)}</span>
          <span className={`w-9 sm:w-11 text-right tabular-nums leading-tight ${strong("best")} ${r.bestPg == null ? "text-stone-400" : barCls(r.bestPg)}`}>
            {r.bestPg == null ? "–" : <>{num(r.bestPg, 1)}<span className="block text-[8px] text-stone-400 whitespace-nowrap">{r.bestSeason}</span></>}
          </span>
          <span className={`w-8 sm:w-11 text-right tabular-nums ${strong("va")} ${r.actualPg < 0 ? "text-red-600" : r.actualPg > bar ? "text-emerald-700" : "text-stone-700"}`}>{num(r.actualPg, 1)}</span>
        </div>
      </div>
      {isOpen && <Lines r={r} onGo={onGo} />}
    </div>
  );
}

// The Look Ahead's expanded row, with the seasons it is judged against on top:
// the player's best earlier season, last active season, this season's preseason
// line, this season's actual. Games and VA per game (headed just "VA") lead, so
// the gap the board ranks on is in the line itself. An actual cell turns green
// or red when it beats or trails the preseason line by a tenth or more
// (turnovers count the other way).
function Lines({ r, onGo }) {
  // The best earlier season gets its own line unless it's the one on top.
  const lines = [
    ...(r.bestSeason && r.bestSeason !== r.lastSeason ? [{ key: "best", label: `${yy(r.bestSeason)} ${r.bestTeam} best`, g: r.bestG, va: r.bestPg, stats: r.bestLine, cls: "text-stone-400" }] : []),
    { key: "prev", label: `${yy(r.lastSeason)} ${r.lastTeam}${r.bestSeason === r.lastSeason ? " best" : ""}`, g: r.lastG, va: r.lastG ? r.lastVa / r.lastG : null, stats: r.lastLine, cls: "text-stone-400" },
    { key: "exp", label: `${yy(r.season)} preseason`, g: r.projG, va: r.projPg, stats: r.eLine, cls: "text-stone-500" },
    { key: "act", label: `${yy(r.season)} actual`, g: r.g, va: r.actualPg, stats: r.aLine, cls: "font-bold text-stone-900" },
  ];
  const tone = (k, e, a) => {
    if (e == null || a == null || Math.abs(a - e) < 0.1) return "";
    return (k === "TOV" ? a < e : a > e) ? "text-green-700" : "text-red-600";
  };
  return (
    <div className="px-2 sm:px-3 py-2 bg-stone-50 border-t border-stone-200">
      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full text-[9px] tabular-nums">
          <thead>
            <tr className="text-stone-400 uppercase tracking-wider">
              <th className="text-left font-normal pr-1"></th>
              <th className="text-right font-normal px-1">G</th>
              <th className="text-right font-normal px-1">VA</th>
              {STAT_KEYS.map((k) => <th key={k} className="text-right font-normal px-1">{k}</th>)}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className={l.cls}>
                <td className="text-left pr-1 whitespace-nowrap">{l.label}</td>
                <td className={`text-right px-1 ${l.key === "act" ? tone("G", r.projG, r.g) : ""}`}>{l.g}</td>
                <td className={`text-right px-1 ${l.key === "act" ? tone("VA", r.projPg, r.actualPg) : ""}`}>{f1(l.va)}</td>
                {l.stats.map((v, j) => (
                  <td key={j} className={`text-right px-1 ${l.key === "act" ? tone(STAT_KEYS[j], r.eLine[j], v) : ""}`}>{f1(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onGo && (
        <button
          type="button"
          onClick={() => onGo({ season: r.season, slug: r.slug, name: r.name, team: null, scope: "regular" })}
          className="mt-1.5 text-[9px] font-bold uppercase tracking-widest text-stone-400 hover:text-stone-900"
        >{r.season} leaderboard →</button>
      )}
    </div>
  );
}

function MipMethod({ model }) {
  const [show, setShow] = useState(false);
  return (
    <div className="mb-4 border border-stone-300 bg-white">
      <button type="button" onClick={() => setShow((s) => !s)} className="w-full px-3 py-2 text-left text-[10px] uppercase tracking-widest text-stone-500 flex items-center gap-2">
        <span className="text-stone-400 text-[10px]">{show ? "▾" : "▸"}</span> How this works
      </button>
      {show && (
        <div className="px-3 pb-3 text-[10px] text-stone-600 leading-relaxed space-y-2">
          <p><span className="font-semibold text-stone-800">Preseason projection.</span> The Look Ahead model’s projection from the summer before: the last three seasons’ per-minute rates and percentages, shrunk toward position and aged, plus projected minutes and games, placed on the roster the player actually played for. It’s priced against the previous season’s league, the way the Look Ahead backtest is. Actual is the season’s VA against that season’s league.</p>
          <p><span className="font-semibold text-stone-800">MIP %.</span> Each player’s chance of winning that season’s award, from one number: the per-game ratio (VA/G + {model.floor}) ÷ (bar + {model.floor}), put through a logistic model fit on all {model.backtest.seasons} winners. VA is measured against an average player, so most role players project at or below zero; the +{model.floor} floor keeps the ratio meaningful for them, and the model chose it. Going from 0 to 8 VA/G scores ×1.40 while a star going from 17 to 26 scores ×1.24, so a role player’s leap counts for more than a star’s. The ratio beat the total gain, the per-game gain, a blend of the two, and either gain with the player’s starting level beside it.</p>
          <p><span className="font-semibold text-stone-800">The bar.</span> The higher of the preseason VA/G and the VA/G of the player’s best earlier season, so a star getting back to his old level hasn’t improved, only returned. A best season counts if the player played at least a quarter as many games as that season’s leader. Seasons before 1980-81 aren’t in the data, so a 1980s veteran’s best can be missing. Adding the career best moved the real winner into the top five in {model.backtest.top5} of {model.backtest.seasons} seasons, from 23 on the projection alone.</p>
          <p><span className="font-semibold text-stone-800">Who’s counted.</span> Players who played enough games and finished above zero VA. From {model.ruleSince} on, enough is the league’s {model.minGames}-game rule, or fewer if the player drew votes for an award the rule covers, since voters could only pick players ruled eligible. Before that it is two-thirds of the games of that season’s leader, which every winner cleared. The fewest games by a winner is Ja Morant’s 57, in 2021-22. A player still below average, which is what zero VA means, isn’t the most improved, however low the projection started. Rookies have no prior season and aren’t listed.</p>
          <p><span className="font-semibold text-stone-800">Blind spots.</span> The projection’s constants were fit on these same seasons, so it is a little kinder to the model than a true out-of-sample run. VA is box-score offense first, so a defensive leap (Dyson Daniels, 2024-25) ranks lower than it deserves, and a winner whose projection was already high (Julius Randle, 2020-21) is the model’s biggest miss.</p>
        </div>
      )}
    </div>
  );
}


// --- MVP, All-NBA, All-Star -------------------------------------------------------

// What differs between the three boards that rank players by one season's VA+.
const PICK = {
  mvp: {
    title: "Most Valuable Player", col: "MVP%", vote: true,
    note: (m, ruled, S) => `The ${S.winner?.rank > m.shown ? `${m.shown - 1} likeliest winners and the real one` : `${m.shown} likeliest winners`}${ruled ? `, ${m.minGames}+ games or ruled eligible` : ""} · ranked by MVP odds`,
    meta: (S) => (S.winner ? `MVP: ${S.winner.name} · ranked #${S.winner.rank} of ${S.field}` : null),
    tag: () => "MVP",
    tiles: (bt) => [["#1", bt.top1], ["Top 3", bt.top3], ["Top 5", bt.top5], ["Median", `#${bt.medianRank}`]],
    tilesNote: (bt) => `Where the real MVP ranked, ${bt.seasons} seasons, each scored by a model fit on the others.`,
  },
  roy: {
    title: "Rookie of the Year", col: "ROY%", vote: true,
    note: () => "Every player in his first NBA season · ranked by ROY odds, from VA+ and minutes per game",
    meta: (S) => (S.winner ? `ROY: ${S.winner.name} · ranked #${S.winner.rank} of ${S.rookies}` : `${S.rookies} rookies`),
    tag: () => "ROY",
    tiles: (bt) => [["#1", bt.top1], ["Top 3", bt.top3], ["Top 5", bt.top5], ["Median", `#${bt.medianRank}`]],
    tilesNote: (bt) => `Where the real Rookie of the Year ranked, ${bt.seasons} seasons, each scored by a model fit on the others.`,
  },
  allnba: {
    title: "All-NBA", col: "Odds",
    note: (m, ruled) => `Chance of an All-NBA place, from season VA+${ruled ? ` · ${m.minGames}+ games or ruled eligible` : ""} · picks tagged by team`,
    meta: (S, list) => `${S.places} places · ${list.filter((r) => r.pick).length} picked`,
    tag: (pick) => pick,
    tiles: (bt) => [["Hit rate", `${Math.round(bt.rate * 100)}%`], ["Picks", `${bt.hits}/${bt.places}`], ["Seasons", bt.seasons]],
    tilesNote: () => "Of each season’s likeliest players (as many as there were places), the share actually picked, each season scored by a model fit on the others.",
  },
  allstar: {
    title: "All-Star", col: "Odds",
    note: (m, ruled, S) => `Chance of an All-Star selection, from ${S.through ? `VA+ in games through ${shortDate(S.through)}, about when the picks were made` : "season VA+"} · selections tagged`,
    meta: (S) => (S.partial ? `${S.places} places assumed · roster only partly known (tournament format)` : `${S.places} selected`),
    tag: () => "★",
    tiles: (bt) => [["Hit rate", `${Math.round(bt.rate * 100)}%`], ["Picks", `${bt.hits}/${bt.places}`], ["Seasons", bt.seasons]],
    tilesNote: () => "Of each season’s likeliest players (as many as were selected), the share actually selected, each season scored by a model fit on the others. Seasons before 1999-00 have no box scores here and aren’t scored; nor are 2024-25 on, whose tournament-format rosters are only partly known.",
  },
};

function PickBoard({ award, data, season, onSeason, focus = null, onGo = null }) {
  // Tap Player, then a name, to open that player's season in By Player.
  const arm = usePlayerArm();
  const cfg = PICK[award];
  const seasons = useMemo(() => Object.keys(data.seasons).sort(), [data]);
  const [open, setOpen] = useState(null);
  const [sortKey, setSortKey] = useState("odds");
  const cur = boardSeason(seasons, season);
  const S = data.seasons[cur];
  const F = data.fields;
  const cols = [
    { key: "odds", label: cfg.col, width: "w-10", title: "Chance of the award", value: (r) => r.p },
    ...(cfg.vote ? [{ key: "vote", label: "Vote", width: "w-8", title: "Share of the vote", value: (r) => r.vote }] : []),
    { key: "va", label: "VA+", width: "w-11", title: "VA+ per game", value: (r) => r.vaPlusPg },
    { key: "g", label: "G", width: "w-6", title: "Games", value: (r) => r.g },
  ];
  const byOdds = S.rows.map((a, k) => ({ ...Object.fromEntries(F.map((f, j) => [f, a[j]])), rank: S.ranks ? S.ranks[k] : k + 1 }));
  const list = sortKey === "odds" ? byOdds : sortByCol(byOdds, cols, sortKey).map((r, k) => ({ ...r, rank: k + 1 }));
  useFocusRow(focus, list.map((r) => r.slug), setOpen);
  const max = Math.max(1e-9, ...list.map((r) => r.p));
  const pick = (s) => { onSeason(s); setOpen(null); };
  const m = data.model, bt = m.backtest;
  const meta = cfg.meta(S, byOdds);

  return (
    <div>
      <SeasonPicker seasons={seasons} cur={cur} onPick={pick}>
        {meta ? <span className="inline-block px-1.5 py-0.5 border border-amber-400 bg-amber-50 text-amber-800">{meta}</span>
          : <span className="italic text-stone-400">Not yet awarded</span>}
      </SeasonPicker>

      <div className="mb-4 border border-stone-300 bg-white">
        <div className="px-3 pt-2.5 pb-1.5 border-b border-stone-200">
          <div className="subhead">{cfg.title} · {cur}</div>
          <div className="text-[9px] italic text-stone-400 mt-0.5">{cfg.note(m, cur >= m.ruleSince, S)} · VA+ per game · tap a column to sort by it, or a player for the season line</div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 px-1.5 sm:px-2 border-b border-stone-200">
          <span className="w-5 sm:w-6 text-right">#</span>
          <span className="w-8 sm:w-10">Team</span>
          {arm.header("flex-1")}
          <SortHeads cols={cols} sortKey={sortKey} onSort={(k) => { setSortKey(k); setOpen(null); }} />
        </div>
        {list.map((r, k) => {
          const tc = teamColor(r.team), isOpen = open === r.slug, picked = !!r.pick;
          const gap = k > 0 && r.rank > list[k - 1].rank + 1;
          return (
            <div key={r.slug} id={`award-row-${r.slug}`} className={`border-b border-stone-100 last:border-0 ${gap ? "border-t border-dashed border-t-stone-300" : ""}`}>
              <div className={`relative overflow-hidden ${picked ? "bg-amber-50" : ""}`}>
                <div className="absolute inset-y-0 left-0 pointer-events-none" style={{ width: `${(r.p / max) * 100}%`, backgroundColor: withAlpha(tc, isOpen ? 0.3 : 0.16) }} aria-hidden />
                <div
                  role="button" tabIndex={0} aria-expanded={isOpen}
                  aria-label={`${r.name} — ${isOpen ? "hide" : "show"} season line`}
                  onClick={arm.rowClick({ name: r.name, slug: r.slug, season: cur, scope: "regular" }, () => setOpen(isOpen ? null : r.slug))}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); arm.rowClick({ name: r.name, slug: r.slug, season: cur, scope: "regular" }, () => setOpen(isOpen ? null : r.slug))(e); } }}
                  className="relative w-full flex items-center gap-1.5 sm:gap-2 text-[10px] py-1.5 px-1.5 sm:px-2 cursor-pointer"
                >
                  <span className="w-5 sm:w-6 text-right tabular-nums text-stone-500">{r.rank}</span>
                  <TeamChip team={r.team} active={isOpen} />
                  <span className="flex-1 min-w-0 flex items-center text-stone-800">
                    <span className="text-stone-400 mr-1 shrink-0" aria-hidden>{isOpen ? "▾" : "▸"}</span>
                    <Name name={r.name} className={arm.nameClass({ name: r.name, slug: r.slug })} />
                    {picked && <WinnerTag award={cfg.tag(r.pick)} />}
                  </span>
                  <span className={`w-10 text-right tabular-nums ${oddsCls(sortKey)}`}>{pct(r.p)}</span>
                  {cfg.vote && <span className={`w-8 text-right tabular-nums ${plainCls(sortKey === "vote")}`}>{voteCell(r.vote)}</span>}
                  <span className={`w-11 text-right tabular-nums ${sortKey === "va" ? "font-bold" : ""} ${r.vaPlusPg < 0 ? "text-red-600" : sortKey === "va" ? "text-stone-900" : "text-stone-700"}`}>{num(r.vaPlusPg, 1)}</span>
                  <span className={`w-6 text-right tabular-nums ${plainCls(sortKey === "g")}`}>{r.g}</span>
                </div>
              </div>
              {isOpen && (
                <div className="px-2 sm:px-3 py-2 bg-stone-50 border-t border-stone-200">
                  <div className="overflow-x-auto no-scrollbar">
                    <table className="w-full text-[9px] tabular-nums">
                      <thead>
                        <tr className="text-stone-400 uppercase tracking-wider">
                          <th className="text-left font-normal pr-1"></th>
                          <th className="text-right font-normal px-1">G</th>
                          <th className="text-right font-normal px-1">VA+</th>
                          {STAT_KEYS.map((key) => <th key={key} className="text-right font-normal px-1">{key}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="font-bold text-stone-900">
                          <td className="text-left pr-1 whitespace-nowrap">{yy(cur)} {r.team}</td>
                          <td className="text-right px-1">{r.g}</td>
                          <td className="text-right px-1">{f1(r.vaPlusPg)}</td>
                          {r.line.map((v, j) => <td key={j} className="text-right px-1">{f1(v)}</td>)}
                        </tr>
                        {r.picks && (
                          // What the All-Star odds read: the games before the picks.
                          <tr className="text-stone-500">
                            <td className="text-left pr-1 whitespace-nowrap">to {shortDate(S.through)}</td>
                            <td className="text-right px-1">{r.picks[0]}</td>
                            <td className="text-right px-1">{f1(r.picks[1])}</td>
                            {r.picks[2].map((v, j) => <td key={j} className="text-right px-1">{f1(v)}</td>)}
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {onGo && (
                    <button type="button" onClick={() => onGo({ season: cur, slug: r.slug, name: r.name, team: null, scope: "regular" })}
                      className="mt-1.5 text-[9px] font-bold uppercase tracking-widest text-stone-400 hover:text-stone-900">{cur} leaderboard →</button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mb-4 p-3 bg-white border border-stone-300">
        <div className="subhead">Against the real {award === "mvp" || award === "roy" ? "award" : "picks"}</div>
        <div className={`mt-2 grid gap-1.5 text-center ${cfg.tiles(bt).length === 4 ? "grid-cols-4" : "grid-cols-3"}`}>
          {cfg.tiles(bt).map(([k, v]) => (
            <div key={k} className="border border-stone-200 bg-stone-50 px-1 py-1.5">
              <div className="text-[8px] uppercase tracking-wider text-stone-400">{k}</div>
              <div className="text-sm font-bold tabular-nums text-stone-900">{v}</div>
            </div>
          ))}
        </div>
        <div className="text-[9px] italic text-stone-400 mt-1">{cfg.tilesNote(bt)}</div>
      </div>

      <PickMethod award={award} model={m} />
    </div>
  );
}

function PickMethod({ award, model }) {
  const [show, setShow] = useState(false);
  const bt = model.backtest;
  return (
    <div className="mb-4 border border-stone-300 bg-white">
      <button type="button" onClick={() => setShow((s) => !s)} className="w-full px-3 py-2 text-left text-[10px] uppercase tracking-widest text-stone-500 flex items-center gap-2">
        <span className="text-stone-400 text-[10px]">{show ? "▾" : "▸"}</span> How this works
      </button>
      {show && (
        <div className="px-3 pb-3 text-[10px] text-stone-600 leading-relaxed space-y-2">
          {award === "roy" ? (
            <>
              <p><span className="font-semibold text-stone-800">ROY %.</span> Each rookie’s chance of winning that season’s award: a logistic model on two numbers, season VA+ (per 82 games) and minutes per game, fit on the top vote-getter of every Rookie of the Year ballot since 1981-82 (co-winners share the weight). Minutes carry the role a rookie was handed, which voters weigh; they’re scaled down for anyone who played fewer than half as many games as the season’s leader, so a short call-up can’t ride a big minutes average. With them the model ranks the real winner first in {bt.top1} of {bt.seasons} seasons, against 30 for VA+ alone. Points per game, games played and plain VA added nothing beside them. Vote is each rookie’s share of the real ballot.</p>
              <p><span className="font-semibold text-stone-800">Who’s counted.</span> Every player in his first NBA season. 1980-81 is where the data starts, so it can’t tell rookies from veterans and has no board.</p>
              <p><span className="font-semibold text-stone-800">Blind spots.</span> Draft slot and preseason hype aren’t in it. On average it gave the real winner {Math.round(bt.meanWinnerP * 100)}% before the vote.</p>
            </>
          ) : award === "mvp" ? (
            <>
              <p><span className="font-semibold text-stone-800">MVP %.</span> Each player’s chance of winning that season’s award: a logistic model on season VA+ (VA plus the D-rating term, scaled to 82 games so the lockout years read the same), fit on all {bt.seasons} winners since 1980-81. VA+ beat plain VA, which the Look Ahead uses. Vote is each player’s share of the real ballot (Basketball-Reference). Fitting to the vote shares instead of the winner left the order unchanged and made the odds less sure of who wins, so they’re shown rather than fit.</p>
              <p><span className="font-semibold text-stone-800">Who’s counted.</span> Each season’s {model.field} best by VA+, plus anyone who drew a vote; from {model.ruleSince} on, only those who met the league’s {model.minGames}-game rule, or drew votes with fewer games because they were ruled eligible. The board lists the {model.shown} likeliest; a winner ranked lower takes the last row.</p>
              <p><span className="font-semibold text-stone-800">Blind spots.</span> Voters’ stories (team record, narrative, fatigue) aren’t in it. On average it gave the real winner {Math.round(bt.meanWinnerP * 100)}% before the vote.</p>
            </>
          ) : (
            <>
              <p><span className="font-semibold text-stone-800">Odds.</span> Each player’s chance of {award === "allnba" ? "an All-NBA place" : "an All-Star selection"}: a logistic model on {award === "allnba" ? "season VA+ (per 82 games)" : "VA+ in the games before the picks, per game his team had played (17 days before the All-Star game, about when reserves are named)"}, with each season’s odds scaled to add up to its real number of places{award === "allnba" ? " (10 before 1988-89, 15 since)" : " (that season’s roster; 24 where it isn’t fully known)"}. Fit on {bt.seasons} seasons of real {award === "allnba" ? "teams" : "rosters"} from Basketball-Reference. {award === "allnba" ? "VA+ beat plain VA, VA per game, games played and combinations of them; filling places by position (two guards, two forwards, a center per team before 2023-24) added nothing." : "Dividing by team games means missed games count against a player. Judging on VA+ per game alone, past a 20 or 25 game minimum, picked the real rosters less well. Seasons before 1999-00 have no box scores here, so they’re scored on the whole season and not fit on."}</p>
              <p><span className="font-semibold text-stone-800">Who’s counted.</span> Each season’s {model.pool} best by VA+, plus anyone picked from outside them{award === "allnba" ? `; from ${model.ruleSince} on, only those who played ${model.minGames} games or were ruled eligible with fewer` : ""}.</p>
              <p><span className="font-semibold text-stone-800">Blind spots.</span> {award === "allstar" ? "Fans, players and coaches choose, a conference at a time; reputation and team record aren’t in this. Injury replacements count as selections. D Rating is the whole season’s, since there’s no midseason figure." : "Voters weigh team success and reputation, which VA+ doesn’t see."}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
