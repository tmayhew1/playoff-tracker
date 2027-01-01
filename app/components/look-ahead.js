"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { valueAdd } from "../scoring";
import { fetchBakedJson } from "../lib/fetch-cache";
import { fmtNum, splitName, teamColor, teamInk, withAlpha } from "../lib/format";
import { Name, TeamChip } from "./player-chips";
import { SortHeads, sortByCol } from "./sort-heads";
import { SeasonTiles } from "./season-tiles";
import { useSeasonLga, useVAMode } from "../lib/va-mode";
import { AWARD_MIN_GAMES, allNbaOrder, allStarOdds, canReachMinGames, mipBar, mipOdds, posGroup, projectWins, simulateAwards, vaPlus } from "../lib/projection-model";
import { preseasonView, updateTeam } from "../lib/in-season";
import { ALL_STAR_PICKS } from "../lib/awards";
import { TEAM_CONF } from "../teams";
import { scrollBehavior } from "../lib/motion";
import { usePlayerArm } from "../lib/player-nav";
import { setAllStarSplit, useAllStarSplit } from "../lib/award-nav";

// The 2026-27 Look Ahead, Explore's projected season (lib/projection-model.js
// for the model, scripts/fit-projection-model.mjs for the fit, and
// /api/projections for the live rosters it is placed on).
//
// The awards are simulated here rather than baked, because they depend on
// who is on a roster: a player the live rosters don't list (retired,
// unsigned) is out of the running. Seeded, so every visit sees the same odds.

export const LOOK_AHEAD_SEASON = "2026-27";

const SIMS = 2000;
// Only the top of the board is simulated: past this the projection is so far
// from fifteenth that a draw never gets there.
const SIM_FIELD = 200;
const PAGE = 25;
// The All-Star roster: 24, as the Awards tab assumes for the tournament years.
const ALL_STAR_PLACES = 24;

const pct = (x) => (x >= 0.995 ? ">99%" : x > 0 && x < 0.005 ? "<1%" : `${Math.round(x * 100)}%`);
const fmt1 = (x) => (Number.isFinite(x) ? fmtNum(x, 1) : "–");
const fmtDate = (s) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const POS_ORDER = { G: 0, F: 1, C: 2 };
// How many characters of surnames and dots a standings row's line holds at
// phone width, before the line would cut off.
const LINEUP_LINE = 28;
// A standings row's five surnames as two lines: three over two when the first
// three fit, otherwise two over three.
function lineupRows(top) {
  const names = top.map((p) => splitName(p.name).last);
  const width = (xs) => xs.join(" · ").length;
  const k = names.length > 3 && width(names.slice(0, 3)) <= LINEUP_LINE ? 3 : 2;
  return [names.slice(0, k), names.slice(k)].filter((r) => r.length);
}

// The Look Ahead's way to its own awards board (LookAhead owns the board's
// state): go(award, slug) switches the board and opens the player, and
// `boards` (awardBoards) says who each board lists.
const AwardGo = createContext(null);
const AWARD_KEY = { MVP: "mvp", MIP: "mip", ROY: "roy", "All-NBA": "allnba", "All-Star": "allstar" };

function InjuredOut({ list }) {
  if (!list?.length) return null;
  return (
    <div className="px-3 py-2 text-[9px] text-stone-500 border-t border-stone-200 leading-snug">
      <span className="uppercase tracking-wider text-red-400">Out for the season: </span>
      {list.map((x) => `${x.name} (${x.injury})`).join(", ")}
    </div>
  );
}

function SectionHead({ title, note }) {
  return (
    <div className="px-3 pt-2.5 pb-1.5 border-b border-stone-200">
      <div className="subhead">{title}</div>
      {note && <div className="text-[9px] italic text-stone-400 mt-0.5">{note}</div>}
    </div>
  );
}

// The simulated awards and the projected standings for one /api/projections
// payload. Neither reads the page's LG AVG / USG-ADJ switch, so they're worked
// out once per payload (fetchBakedJson hands back the same object) and shared
// by the Look Ahead and the award boxes on a 2026-27 player card.
const _model = new WeakMap();
function lookAheadModel(data) {
  if (!_model.has(data)) {
    // A player on no current roster stays in the data (the live join can miss
    // a name) but leaves the board and the awards.
    const live = data.rosters === "live";
    const rostered = data.players.filter((p) => !live || p.team).sort((a, b) => b.va - a.va);
    const model = { awards: simAwards(data, rostered), mip: mipNow(data, rostered), teams: standings(data, rostered) };
    const bySlug = Object.fromEntries(rostered.map((p) => [p.slug, p]));
    _model.set(data, { ...model, boards: awardBoards(data, model, bySlug) });
  }
  return _model.get(data);
}

// The season simulated on the Awards tab's own models (scripts/bake-awards.mjs,
// served with the projection as `awardModels`): the ballot reads VA+, as
// theirs do, and every rookie is in the field so ROY has its whole class.
// Without them, the MVP model fit with the projection, on plain VA.

// Defensive VA per minute in the games already played, off this season's D
// Rating; without one, the projected rate (from the last three seasons).
const playedDpm = (p) => (p.ytdDva != null && p.ytd?.mp > 0 ? p.ytdDva / p.ytd.mp : p.dpm);
// A player's defense over the season: the games played as they were, the
// games left as projected. Null when neither is known; a rookie, with no NBA
// defense to project from, is taken as average for the games left.
function defenseVa(p) {
  if (p.ytd?.mp > 0 && p.rest && p.ytdDva != null) return p.ytdDva + (p.dpm || 0) * p.rest.mp;
  return p.dpm != null ? p.dpm * p.row.mp : null;
}
// VA+ in the games that count toward the All-Star picks, all of them played.
const picksVaPlus = (p) => vaPlus(p.picks.va, playedDpm(p), p.picks.mp);

function simAwards(data, players) {
  const am = data.awardModels;
  const ballot = (va, mp, p) => (am ? vaPlus(va, p.dpm, mp) : va);
  // The games already played carry this season's defense, not the projected one.
  const played = (va, mp, p) => (am ? vaPlus(va, playedDpm(p), mp) : va);
  const ballotVa = (p) => (am ? p.va + (defenseVa(p) ?? 0) : p.va);
  const byBallot = [...players].sort((a, b) => ballotVa(b) - ballotVa(a));
  const field = [...byBallot.slice(0, SIM_FIELD), ...byBallot.slice(SIM_FIELD).filter((p) => p.rookie)];
  const rookiePool = data.params?.rookie?.pool;
  // In season, the games played are banked and only the rest is drawn
  // (lib/projection-model.js simulateAwards, `ytd`).
  const entry = (p) => (p.rest
    ? { g: p.rest.g, va: ballot(p.restVa, p.rest.mp, p), rangeVa: p.restVa, maxG: p.maxRest, shrink: p.shrink,
      ytd: p.ytd ? { g: p.ytd.g, va: played(p.ytdVa, p.ytd.mp, p), rangeVa: p.ytdVa } : null }
    : { g: p.row.g, va: ballotVa(p), rangeVa: p.va });
  const res = simulateAwards(field.map((p) => ({ key: p.slug, ...entry(p), mpg: p.mpg, rookie: !!p.rookie, pool: p.rookie ? rookiePool : null })),
    am ? { a: am.mvp.beta } : data.mvp.model, data.pool,
    { sims: SIMS, roy: am?.roy || null });
  // Not simulated: each player's chance on the games played so far. Before
  // opening night there are none, and the projected season stands in.
  if (am?.allstar?.stages) {
    const inSeason = players.some((p) => p.picks?.g > 0);
    const share = inSeason ? Math.min(1, Math.max(...players.map((p) => p.picks?.teamGames || 0)) / ALL_STAR_PICKS[LOOK_AHEAD_SEASON].teamGames) : 1;
    const star = allStarOdds(players.filter((p) => !inSeason || p.picks?.g > 0).map((p) => ({
      key: p.slug, conf: TEAM_CONF[p.team] || null, x: inSeason ? picksVaPlus(p) / p.picks.teamGames : ballotVa(p) / 82,
    })), am.allstar, share, ALL_STAR_PLACES);
    for (const r of res) { const o = star.get(r.key); r.allStar = o?.all || 0; r.allStarConf = o?.conf || 0; }
  }
  return { bySlug: Object.fromEntries(res.map((r) => [r.key, r])), res };
}

// What the preseason projection expected of a player, in VA per game — half
// of the bar the MIP model measures them against, beside their career best. None for a rookie (nothing to
// improve on) or a player the projection never had (no preseason read).
export function mipExpected(p) {
  if (p.rookie || p.unprojected || !p.preseason?.row?.g) return null;
  return p.preseason.va / p.preseason.row.g;
}

// Most Improved as the season stands (lib/projection-model.js mipOdds): each
// returning player's VA/G in the games actually played against the VA/G the
// preseason projection expected or their best earlier season, whichever is
// higher — not the in-season projection, and nothing
// simulated. Null before opening night or without the Awards tab's fit.
function mipNow(data, players) {
  const model = data.awardModels?.mip;
  if (!model || !data.inSeason) return null;
  return mipOdds(players.map((p) => ({ key: p.slug, g: p.ytd?.g || 0, va: p.ytdVa || 0, e: mipExpected(p), best: model.best?.[p.slug]?.[1] ?? null, rookie: !!p.rookie, canQualify: canStillQualify(p) })), model);
}

// Projected standings (lib/projection-model.js projectWins): each roster's
// VA+ — VA after the team context plus projected defense — best to worst,
// and the record the team is coming off. Priced on LG AVG, which the wins
// model was fit on, whatever the switch says.
function standings(data, players) {
  const by = {};
  for (const p of players) if (p.team) (by[p.team] ||= []).push(p);
  const rec = data.lastRecords || {};
  const lastPct = (t) => (rec[t] ? rec[t].w / (rec[t].w + rec[t].l) : 0.5);
  // The preseason read of each roster — the line before any game, so the
  // season's results aren't counted twice — then, once games are played,
  // mixed with each team's point margin so far (lib/in-season.js).
  const pre = (p) => p.preseason || p;
  const proj = data.wins ? projectWins(data.wins, Object.fromEntries(Object.entries(by).map(([t, list]) =>
    [t, { vaPlus: list.map((p) => vaPlus(pre(p).va, p.dpm, pre(p).row.mp)), lastPct: lastPct(t) }]))) : {};
  const ins = data.inSeason;
  if (ins) for (const t of Object.keys(proj)) proj[t] = updateTeam(proj[t].winPct, ins.records[t], ins.model.team);
  return Object.entries(by).map(([t, list]) => {
    // The row's five names: the five with the most projected minutes, laid
    // out like a lineup — guards, then forwards, then centers.
    const top = [...list].sort((a, b) => b.row.mp - a.row.mp).slice(0, 5)
      .sort((a, b) => POS_ORDER[posGroup(a.pos)] - POS_ORDER[posGroup(b.pos)]);
    return { team: t, conf: TEAM_CONF[t] || "?", wins: proj[t]?.wins ?? 41, last: ins ? ins.standings?.[t] || ins.records[t] || { w: 0, l: 0 } : rec[t] || null, top };
  }).sort((a, b) => b.wins - a.wins);
}

// The "Now" order: the league's own seeds when the standings carry them
// (they hold the tiebreakers), else win percentage, then wins, then the
// projection.
const pctOf = (r) => (r && r.w + r.l > 0 ? r.w / (r.w + r.l) : 0.5);
function byNow(a, b) {
  if (a.last?.seed && b.last?.seed) return a.last.seed - b.last.seed;
  return pctOf(b.last) - pctOf(a.last) || (b.last?.w || 0) - (a.last?.w || 0) || b.wins - a.wins;
}

// Every projected player's simulated odds, for the award boxes on a 2026-27
// player card (award-boxes.js, which loads this chunk only when one opens).
// A player outside the simulated field is at zero; a rookie also has ROY. The
// All-Star odds come both ways the board shows them (lib/award-nav.js
// useAllStarSplit): `allstar` 12 a conference, `allstarAll` 24 league-wide.
// `listed` names the boards the player has a row on, by those same keys.
let _odds = null;
export function lookAheadOdds() {
  return (_odds ||= fetchBakedJson("/api/projections").then((data) => {
    const { awards: { bySlug }, mip: mipBy, boards } = lookAheadModel(data);
    return Object.fromEntries(data.players.map((p) => {
      const r = bySlug[p.slug];
      const mip = mipBy?.get(p.slug) ?? null;
      return [p.slug, { mvp: r?.mvp || 0, mip, roy: p.rookie ? r?.roy || 0 : null, allnba: r?.allNba || 0, allstar: r?.allStarConf || 0, allstarAll: r?.allStar || 0,
        listed: Object.keys(boards).filter((k) => boards[k].listed.has(p.slug)) }];
    }));
  }).catch((e) => { _odds = null; throw e; }));
}

// The projected standings' wins by team — the tiebreak for teams level in
// Explore's standings this season — without simulating the awards.
let _wins = null;
export function lookAheadWins() {
  return (_wins ||= fetchBakedJson("/api/projections").then((data) => {
    const rostered = data.players.filter((p) => data.rosters !== "live" || p.team);
    return Object.fromEntries(standings(data, rostered).map((t) => [t.team, t.wins]));
  }).catch((e) => { _wins = null; throw e; }));
}

function useProjection() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let cancelled = false;
    fetchBakedJson("/api/projections")
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setError(e.message || "Load failed"); });
    return () => { cancelled = true; };
  }, []);
  return { data, error };
}

// `target` — an award box on a 2026-27 player card — is where the page opens:
// { award, slug }, that awards board with the player open. onTargetHandled
// clears it.
export function LookAhead({ target = null, onTargetHandled = null }) {
  const { data, error } = useProjection();
  // Tap Player, then a name, to open that player's season so far in By Player:
  // one switch for the standings' rosters, one for the players board.
  const rosterArm = usePlayerArm(), listArm = usePlayerArm();
  const toPlayer = (p) => ({ name: p.name, slug: p.slug || null, season: LOOK_AHEAD_SEASON, scope: "regular" });
  const [team, setTeam] = useState(null);
  const [openTeam, setOpenTeam] = useState(null); // the standings row dropped open
  // The standings' order: "proj" (projected wins) or "now" (the record). The
  // bars stay projected wins either way.
  const [standSort, setStandSort] = useState("proj");
  const [expanded, setExpanded] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [showMethod, setShowMethod] = useState(false);
  // The awards board's tab and open row live here, so an award card anywhere
  // on the page can switch the board to that award and open the player on it.
  const [awardSub, setAwardSub] = useState("mvp");
  const [awardOpen, setAwardOpen] = useState(null);
  const goToAward = useCallback((award, slug) => {
    setAwardSub(award);
    setAwardOpen(slug);
    requestAnimationFrame(() => (document.getElementById(`la-award-${slug}`) || document.getElementById("la-awards"))
      ?.scrollIntoView({ block: "center", behavior: scrollBehavior() }));
  }, []);
  const { usgAdj } = useVAMode();

  // The table follows the LG AVG / USG-ADJ switch, priced against this season's
  // league once games are played and the last season's before that. The awards
  // don't follow it: the MVP model was fit on plain VA.
  const lgaPre = useSeasonLga(data?.base || "2025-26");
  const lga = useSeasonLga(data?.inSeason ? LOOK_AHEAD_SEASON : data?.base || "2025-26");
  const players = useMemo(() => {
    if (!data) return [];
    const live = data.rosters === "live";
    return data.players
      .filter((p) => !live || p.team)
      // MIP odds ride on the player, so the board, the row's cards and the
      // award boxes all read the one number (null: not a candidate).
      .map((p) => ({ ...p, vaShown: valueAdd(p.row, lga), mip: lookAheadModel(data).mip?.get(p.slug) ?? null, best: data.awardModels?.mip?.best?.[p.slug] ?? null }))
      .sort((a, b) => b.vaShown - a.vaShown);
  }, [data, lga]);
  const offRoster = useMemo(() => (data?.rosters === "live"
    ? data.players.filter((p) => !p.team && p.va > 150).sort((a, b) => b.va - a.va) : []), [data]);
  const model = useMemo(() => (data ? lookAheadModel(data) : null), [data]);
  const awards = model?.awards, teams = model?.teams || [];
  const awardGo = useMemo(() => ({ go: goToAward, boards: model?.boards }), [goToAward, model]);

  // Arriving from an award box: open the board it named once the page is up.
  useEffect(() => {
    if (!target || !model) return;
    goToAward(target.award, target.slug);
    onTargetHandled?.();
  }, [target, model, goToAward, onTargetHandled]);

  if (error) return <div className="text-[10px] text-red-600 py-4 text-center px-2 break-words">Couldn’t load the projection — {error}</div>;
  if (!data || !awards) return <div className="text-[10px] text-stone-500 italic py-4 text-center">Projecting 2026-27…</div>;
  const ins = data.inSeason;

  const pBySlug = Object.fromEntries(players.map((p) => [p.slug, p]));
  const bt = data.backtest;

  const rows = team ? players.filter((p) => p.team === team) : players;
  const visible = showAll || team ? rows : rows.slice(0, PAGE);
  const maxAbs = Math.max(1, ...rows.map((p) => Math.abs(p.vaShown)));
  const rankOf = new Map(players.map((p, i) => [p.slug, i + 1]));

  return (
    <AwardGo.Provider value={awardGo}>
    <div>
      {/* Teams */}
      <div className="mb-4 border border-stone-300 bg-white">
        <SectionHead
          title="Projected Standings"
          note={data.wins
            ? `${ins ? `Record through ${throughLabel(ins)} plus the rest of the schedule, projected` : "Projected"} from each roster’s VA+${data.injuries && data.injuries !== "none" ? " (injuries out)" : ""}${ins ? " and point margin so far" : " and last season’s record"}, typically within ±${Math.round(data.wins.rmseWins)} wins. Tap a team for its roster${data.rosters === "live" ? "" : ` (live rosters unavailable, so players are on their last ${data.base} team)`}, or Proj / ${ins ? "Now" : "Last"} to sort — the bars stay projected wins.`
            : "Wins model not fit yet"}
        />
        {["W", "E"].map((conf) => {
          const list = teams.filter((t) => t.conf === conf);
          if (standSort === "now") list.sort(byNow);
          if (!list.length) return null;
          const maxW = Math.max(1, ...teams.map((t) => t.wins));
          return (
            <div key={conf} className="border-b border-stone-200 last:border-0">
              <div className="px-3 pt-2 pb-1 flex items-baseline justify-between text-[9px] uppercase tracking-widest">
                <span className="font-bold text-stone-700">{conf === "E" ? "East" : "West"}</span>
                <span className="text-stone-400 tracking-wider">
                  {[["proj", "Proj"], ["now", ins ? "Now" : "Last"]].map(([k, label], j) => (
                    <span key={k}>
                      {j > 0 && " · "}
                      <button
                        type="button"
                        onClick={() => setStandSort(k)}
                        aria-pressed={standSort === k}
                        className={`uppercase tracking-wider ${standSort === k ? "text-stone-800 font-bold underline underline-offset-2" : "hover:text-stone-600"}`}
                      >
                        {label}
                      </button>
                    </span>
                  ))}
                </span>
              </div>
              {list.map((t, i) => {
                const tc = teamColor(t.team), w = Math.round(t.wins), isOpen = openTeam === t.team;
                const roster = isOpen ? players.filter((p) => p.team === t.team).sort((a, b) => vaPlusShown(b) - vaPlusShown(a)) : [];
                const rosterMax = Math.max(1, ...roster.map((p) => Math.abs(vaPlusShown(p))));
                return (
                  <div key={t.team} className={i === 5 || i === 9 ? "border-b border-dashed border-stone-300" : "border-b border-stone-100"}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => { setOpenTeam(isOpen ? null : t.team); setExpanded(null); }}
                      className="relative w-full overflow-hidden text-left"
                    >
                      <div className="absolute inset-y-0 left-0 pointer-events-none" style={{ width: `${(t.wins / maxW) * 100}%`, backgroundColor: withAlpha(tc, isOpen ? 0.3 : 0.16) }} aria-hidden />
                      <div className="relative flex items-center gap-1.5 sm:gap-2 text-[10px] py-1.5 px-1.5 sm:px-2">
                        <span className="w-5 sm:w-6 text-right tabular-nums text-stone-500">{i + 1}</span>
                        <TeamChip team={t.team} active={isOpen} />
                        {/* Always two lines: three names over two, the perimeter players
                            on top — or two over three, the guards on top, when three
                            surnames won't fit on one line. */}
                        <span className="flex-1 min-w-0 min-h-[2.75em] flex items-center text-stone-600 leading-snug">
                          <span className="min-w-0">
                            {lineupRows(t.top).map((row, r) => (
                              <span key={r} className="block truncate">
                                {r === 0 && <span className="text-stone-400 mr-1" aria-hidden>{isOpen ? "▾" : "▸"}</span>}
                                {row.join(" · ")}
                              </span>
                            ))}
                          </span>
                        </span>
                        <span className={`w-12 text-right tabular-nums shrink-0 ${standSort === "proj" ? "font-bold text-stone-900" : "text-stone-600"}`}>{w}–{82 - w}</span>
                        <span className={`w-10 text-right tabular-nums shrink-0 ${standSort === "now" ? "font-bold text-stone-900" : ins ? "text-stone-600" : "text-stone-400"}`}>{t.last ? `${t.last.w}–${t.last.l}` : "—"}</span>
                      </div>
                    </button>
                    {isOpen && (
                      <div className="bg-stone-50/60 border-t border-stone-200 pl-2 sm:pl-4">
                        <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 px-1.5 sm:px-2 border-b border-stone-200">
                          <span className="w-5 sm:w-6 text-right">#</span>
                          {rosterArm.header("flex-1")}
                          <span className="w-6 text-right">G</span>
                          <span className="w-12 text-right">VA</span>
                          <span className="w-12 text-right">VA+</span>
                          <span className="w-10 text-right">VA+/G</span>
                        </div>
                        {roster.map((p) => (
                          <LeaderRow
                            withVaPlus starter={t.top.some((s) => s.slug === p.slug)}
                            key={p.slug} p={p} rank={rankOf.get(p.slug)} maxAbs={rosterMax} lga={lga} sim={awards.bySlug[p.slug]}
                            isOpen={expanded === p.slug} onToggle={rosterArm.rowClick(toPlayer(p), () => setExpanded(expanded === p.slug ? null : p.slug))}
                            nameClass={rosterArm.nameClass(toPlayer(p))}
                          />
                        ))}
                        <InjuredOut list={data.injuredOut?.[t.team]} />
                        {data.unprojected?.[t.team]?.length > 0 && (
                          <div className="px-3 py-2 text-[9px] text-stone-500 border-t border-stone-200 leading-snug">
                            <span className="uppercase tracking-wider text-stone-400">Not projected: </span>
                            {data.unprojected[t.team].join(", ")}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <AwardsBoard boards={model.boards} pBySlug={pBySlug} lga={lga} lgaPre={lgaPre} pool={data.pool} usgAdj={usgAdj}
        sub={awardSub} setSub={setAwardSub} open={awardOpen} setOpen={setAwardOpen} />

      {/* Projected leaders */}
      <div className="mb-4 border border-stone-300 bg-white">
        <div className="px-3 pt-2.5 pb-1.5 border-b border-stone-200 flex items-center justify-between gap-2">
          <div>
            <div className="subhead">Projected Leaders</div>
            {ins && <div className="text-[9px] italic text-stone-400 mt-0.5">Season totals: VA banked through {throughLabel(ins)} plus the games left</div>}
          </div>
          <select
            value={team || ""}
            onChange={(e) => { setTeam(e.target.value || null); setExpanded(null); }}
            className="text-[10px] font-semibold text-stone-700 bg-white border border-stone-300 px-1.5 py-0.5"
            aria-label="Filter by team"
          >
            <option value="">All teams</option>
            {[...teams].sort((a, b) => a.team.localeCompare(b.team)).map((t) => <option key={t.team} value={t.team}>{t.team}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 px-1.5 sm:px-2 border-b border-stone-200">
          <span className="w-5 sm:w-6 text-right">#</span>
          <span className="w-8 sm:w-10">Team</span>
          {listArm.header("flex-1")}
          <span className="w-6 text-right">G</span>
          <span className="w-12 text-right">VA</span>
          <span className="w-10 text-right">VA/G</span>
        </div>
        {visible.map((p) => (
          <LeaderRow
            key={p.slug} p={p} rank={rankOf.get(p.slug)} maxAbs={maxAbs} lga={lga} sim={awards.bySlug[p.slug]}
            isOpen={expanded === p.slug} onToggle={listArm.rowClick(toPlayer(p), () => setExpanded(expanded === p.slug ? null : p.slug))}
            nameClass={listArm.nameClass(toPlayer(p))}
            activeTeam={team} onTeam={(t) => { setTeam(team === t ? null : t); setExpanded(null); }}
          />
        ))}
        {!team && rows.length > PAGE && (
          <button
            type="button"
            onClick={() => setShowAll((s) => !s)}
            className="w-full text-center py-2 text-[10px] uppercase tracking-widest text-stone-500 hover:text-stone-900 border-t border-stone-200"
          >{showAll ? `Show top ${PAGE}` : `Show all ${rows.length}`}</button>
        )}
        {team && <InjuredOut list={data.injuredOut?.[team]} />}
        {team && data.unprojected?.[team]?.length > 0 && (
          <div className="px-3 py-2 text-[9px] text-stone-500 border-t border-stone-200 leading-snug">
            <span className="uppercase tracking-wider text-stone-400">Not projected (no NBA seasons): </span>
            {data.unprojected[team].join(", ")}
          </div>
        )}
      </div>

      {offRoster.length > 0 && (
        <div className="mb-4 px-3 py-2 bg-white border border-stone-300 text-[9px] text-stone-500 leading-snug">
          <span className="uppercase tracking-wider text-stone-400">Projected, but on no current roster: </span>
          {offRoster.slice(0, 20).map((p) => p.name).join(", ")}{offRoster.length > 20 ? `, +${offRoster.length - 20} more` : ""}
        </div>
      )}

      {/* Accuracy */}
      <div className="mb-4 p-3 bg-white border border-stone-300">
        <div className="subhead">How accurate</div>
        <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
          {[
            ["VA correlation", fmtNum(bt.corr, 2), fmtNum(bt.corrNaive, 2)],
            ["Avg miss (VA)", Math.round(bt.mae), Math.round(bt.maeNaive)],
            ["Top-25 hits", bt.top25Hit, bt.top25HitNaive],
          ].map(([label, model, naive]) => (
            <div key={label} className="border border-stone-200 bg-stone-50 px-1 py-1.5">
              <div className="text-[8px] uppercase tracking-wider text-stone-400">{label}</div>
              <div className="text-sm font-bold tabular-nums text-stone-900">{model}</div>
              <div className="text-[8px] text-stone-400 tabular-nums">vs {naive} naive</div>
            </div>
          ))}
        </div>
        <div className="text-[9px] italic text-stone-400 mt-1">
          Backtest: {bt.season} projected from data through the season before, {bt.players} players with {bt.minMinutes}+ min. “Naive” repeats each player’s previous season.
        </div>
      </div>

      {/* Method */}
      <div className="mb-4 border border-stone-300 bg-white">
        <button type="button" onClick={() => setShowMethod((s) => !s)} className="w-full px-3 py-2 text-left text-[10px] uppercase tracking-widest text-stone-500 flex items-center gap-2">
          <span className="text-stone-400 text-[10px]">{showMethod ? "▾" : "▸"}</span> How this works
        </button>
        {showMethod && <Method data={data} />}
      </div>
    </div>
    </AwardGo.Provider>
  );
}


// The projected awards, laid out like the Awards tab's boards: one sub-page per
// award, each player's odds beside their projected VA+ per game and games (for
// MIP, VA per game so far beside the preseason and career-best bar), tap a player for
// the projected line. MIP only once games have been played: before that every
// player is exactly on their projection.
const AWARD_SUBS = [["mvp", "MVP"], ["mip", "MIP"], ["roy", "ROY"], ["allnba", "All-NBA"], ["allstar", "All-Star"]];
const BOARD = {
  mvp: { title: "Most Valuable Player", col: "MVP%", odds: (r) => r.mvp, shown: 10, note: "The 10 likeliest winners · 65-game rule applied" },
  mip: { title: "Most Improved", col: "MIP%", improvers: true,
    note: "VA per game so far against the preseason projection or the player’s best earlier season, whichever is higher · rookies excluded · to count: half the leader’s games so far, still able to reach 65, and above zero" },
  roy: { title: "Rookie of the Year", col: "ROY%", odds: (r) => r.roy, rookies: true, note: "Every projected rookie · from VA+ and minutes per game" },
  allnba: { title: "All-NBA", col: "Odds", odds: (r) => r.allNba, byVaPlus: true, teams: true,
    note: "Teams go by projected VA+ per game, among players who can still reach 65 games · odds are the chance of making any of the three teams, health included" },
  allstar: { title: "All-Star", col: "Odds", odds: (r, split) => (split ? r.allStarConf : r.allStar), cut: ALL_STAR_PLACES,
    byVaPlus: true,
    note: (split, soFar) => `In order of VA+ per game ${soFar ? "so far" : "projected"}, among players who can still reach 65 games · odds are the chance of a selection${soFar ? ", a missed game counting as zero" : ""} · ${split ? `${ALL_STAR_PLACES / 2} West, ${ALL_STAR_PLACES / 2} East` : `${ALL_STAR_PLACES} places, either conference`}` },
};
const BOARD_SHOWN = 30;
const fmtSigned = (x) => (Number.isFinite(x) ? `${x < 0 ? "−" : ""}${fmtNum(Math.abs(x), 1)}` : "–");

// Games played, plus the most the schedule and a reported injury leave him.
// The All-Star board (`atPicks`) stops at the picks: once they're made, a later
// injury doesn't take a player off it.
const canStillQualify = (p, atPicks = false) => atPicks && p.picks && "row" in p.picks
  ? canReachMinGames(p.picks.g, 82 - p.picks.teamGames)
  : canReachMinGames(p.ytd?.g || 0, p.maxRest ?? 82 - (p.injury?.toMiss || 0));

const hasMipBoard = (data) => !!(data.awardModels?.mip && data.inSeason);
const mipNowOf = (p) => (p.ytd?.g ? p.ytdVa / p.ytd.g : null);

// One board's players in its own order, in the groups it draws, before any
// column sort. The board and the award boxes that open it (`listed`: who has a
// row) both read this, so a box only offers a way in when there's a row to open.
function awardBoard(data, { awards, mip }, pBySlug, cur, split) {
  const cfg = BOARD[cur];
  // MIP isn't simulated, so its board is every candidate, not the simulated field.
  const entries = cfg.improvers
    ? Object.values(pBySlug).filter((p) => mip?.get(p.slug) != null).map((p) => ({ r: awards.bySlug[p.slug] || { key: p.slug }, p, odds: mip.get(p.slug) }))
    : awards.res.map((r) => ({ r, p: pBySlug[r.key], odds: cfg.odds(r, split) || 0 }))
      .filter((e) => e.p && (!cfg.rookies || e.p.rookie));
  // The All-Star board reads the games played, and shows those: VA+ and games
  // so far, where the other boards show the projected season.
  const soFar = cur === "allstar" && hasMipBoard(data);
  const vpOf = (p) => (soFar ? (p.picks ? picksVaPlus(p) : 0) : p.va + (defenseVa(p) ?? 0));
  const gOf = (p) => (soFar ? p.picks?.g || 0 : p.row.g);
  // All-NBA and All-Star go by VA+ per game among players who can still reach
  // the games minimum; every other board goes by odds.
  const ranked = cfg.byVaPlus
    ? allNbaOrder(entries.map((e) => ({ ...e, vpg: gOf(e.p) ? vpOf(e.p) / gOf(e.p) : -Infinity, canQualify: gOf(e.p) > 0 && canStillQualify(e.p, soFar) })))
    : [...entries].sort((a, b) => b.odds - a.odds || vpOf(b.p) - vpOf(a.p));
  const bySplit = cur === "allstar" && split;
  const groups = cfg.teams
    ? [["First Team", 0, 5], ["Second Team", 5, 10], ["Third Team", 10, 15], ["Honorable Mentions", 15, BOARD_SHOWN]]
      .map(([head, from, to]) => ({ head, rows: ranked.slice(from, to) }))
    : bySplit
    ? [["W", "West"], ["E", "East"]].map(([c, head]) => ({
      head, restart: true, cut: ALL_STAR_PLACES / 2,
      rows: ranked.filter((e) => TEAM_CONF[e.p.team] === c).slice(0, BOARD_SHOWN / 2),
    }))
    : [{ rows: ranked.slice(0, cfg.shown || BOARD_SHOWN), cut: cfg.cut }];
  return { groups, soFar, bySplit, vpOf, gOf, listed: new Set(groups.flatMap((g) => g.rows.map((e) => e.r.key))) };
}

// Every board the payload can fill, keyed like lookAheadOdds: the All-Star
// board both ways it can be split.
function awardBoards(data, model, pBySlug) {
  const at = (award, split = false) => awardBoard(data, model, pBySlug, award, split);
  return {
    mvp: at("mvp"), allnba: at("allnba"),
    ...(data.awardModels ? { roy: at("roy"), allstar: at("allstar", true), allstarAll: at("allstar") } : {}),
    ...(hasMipBoard(data) ? { mip: at("mip") } : {}),
  };
}
const boardKey = (award, split) => (award === "allstar" && !split ? "allstarAll" : award);

function AwardsBoard({ boards, pBySlug, lga, lgaPre, pool, usgAdj, sub, setSub, open, setOpen }) {
  // Tap Player, then a name, to open that player's season so far in By Player.
  const arm = usePlayerArm();
  // All-Star: 12 a conference, as the roster is picked, or the 24 likeliest league-wide.
  const split = useAllStarSplit();
  const [sort, setSort] = useState({ board: null, key: null });
  const subs = AWARD_SUBS.filter(([k]) => boards[k]);
  // A board the payload can't fill (MIP before opening night) falls back to MVP.
  const cur = subs.some(([k]) => k === sub) ? sub : "mvp";
  const cfg = BOARD[cur];
  // The board's players as the page shows them: VA follows its LG AVG / USG-ADJ switch.
  const { groups: boardGroups, soFar, bySplit, vpOf, gOf } = boards[boardKey(cur, split)];
  const ownGroups = boardGroups.map((g) => ({ ...g, rows: g.rows.map((e) => ({ ...e, p: pBySlug[e.p.slug] || e.p })) }));
  // Wide enough for "Proj VA+" and its sort arrow on one line.
  const vaCol = soFar ? "w-11" : "w-[4.25rem]";
  // Every number column sorts, high to low; `value` is what it sorts on. The
  // pick belongs to the board it was made on, so each board opens in its own order.
  const cols = [
    { key: "odds", label: cfg.col, width: "w-10", title: "Chance of the award", value: (e) => e.odds },
    ...(cfg.improvers ? [
      { key: "proj", label: "Proj", width: "w-11", title: "Preseason projected VA per game", value: (e) => mipExpected(e.p) },
      { key: "best", label: "Best", width: "w-11", title: "VA per game in the player's best earlier season", value: (e) => e.p.best?.[1] },
      { key: "va", label: "VA", width: "w-11", title: "VA per game so far", value: (e) => mipNowOf(e.p) },
    ] : [
      { key: "va", label: soFar ? "VA+" : "Proj VA+", width: vaCol, title: soFar ? "VA+ per game so far" : "Projected VA+ per game", value: (e) => (gOf(e.p) ? vpOf(e.p) / gOf(e.p) : null) },
      { key: "g", label: soFar ? "G" : "Proj G", width: "w-11", title: soFar ? "Games played so far" : "Projected games", value: (e) => gOf(e.p) },
    ]),
  ];
  const ownSort = cfg.byVaPlus ? "va" : "odds";
  const sortKey = sort.board === cur && cols.some((c) => c.key === sort.key) ? sort.key : ownSort;
  const strong = (k) => (sortKey === k ? "font-bold" : "");
  // Sorted by another column, the same players in one list: the All-NBA teams
  // and the All-Star cut line only mean something in the board's own order.
  // The conferences stay apart.
  const resort = (rows) => sortByCol(rows, cols, sortKey);
  const groups = sortKey === ownSort ? ownGroups
    : bySplit ? ownGroups.map((g) => ({ ...g, cut: null, rows: resort(g.rows) }))
    : [{ rows: resort(ownGroups.flatMap((g) => g.rows)) }];
  const max = Math.max(1e-9, ...groups.flatMap((g) => g.rows.map((e) => e.odds)));
  const subCls = (active) =>
    `text-[10px] font-bold uppercase tracking-wider px-0.5 py-2 border whitespace-nowrap ${active ? "bg-stone-900 text-white border-stone-900" : "bg-white text-stone-600 border-stone-300 hover:bg-stone-50"}`;
  let rank = 0;
  return (
    <div id="la-awards" className="mb-4">
      <div className={`mb-2 grid gap-1 ${subs.length === 5 ? "grid-cols-5" : subs.length === 4 ? "grid-cols-4" : "grid-cols-2"}`} role="tablist" aria-label="Award">
        {subs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={cur === k} onClick={() => { setSub(k); setOpen(null); }} className={subCls(cur === k)}>{label}</button>
        ))}
      </div>
      <div className="border border-stone-300 bg-white">
        <div className="px-3 pt-2.5 pb-1.5 border-b border-stone-200">
          <div className="subhead">{cfg.title} · {LOOK_AHEAD_SEASON}</div>
          <div className="text-[9px] italic text-stone-400 mt-0.5">{typeof cfg.note === "function" ? cfg.note(split, soFar) : cfg.note}{cfg.improvers ? "" : cur === "allstar" ? "" : ` · share of ${fmtNum(SIMS)} simulated seasons${cfg.byVaPlus ? "" : " · VA+ per game"}`}{usgAdj ? " · priced on LG AVG" : ""} · tap a column to sort by it, or a player for the {soFar ? "season so far" : cfg.improvers ? "preseason line" : "projected line"}</div>
          {cur === "allstar" && (
            <div className="mt-1.5 flex border border-stone-300" role="group" aria-label="All-Star places">
              {[[true, `${ALL_STAR_PLACES / 2} West / ${ALL_STAR_PLACES / 2} East`], [false, `${ALL_STAR_PLACES} Total`]].map(([v, label]) => (
                <button key={label} type="button" aria-pressed={split === v} onClick={() => { setAllStarSplit(v); setOpen(null); }}
                  className={`flex-1 text-[9px] font-bold uppercase tracking-wider px-2 py-1 ${split === v ? "bg-stone-900 text-white" : "bg-white text-stone-600 hover:bg-stone-50"}`}>{label}</button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 px-1.5 sm:px-2 border-b border-stone-200">
          <span className="w-5 sm:w-6 text-right">#</span>
          <span className="w-8 sm:w-10">Team</span>
          {arm.header("flex-1")}
          <SortHeads cols={cols} sortKey={sortKey} onSort={(key) => { setSort({ board: cur, key }); setOpen(null); }} />
        </div>
        {groups.map((g, gi) => (
          <div key={gi} className={gi ? "border-t border-dashed border-stone-300" : ""}>
            {g.head && <div className="px-3 pt-2 pb-1 text-[9px] font-bold uppercase tracking-widest text-stone-700">{g.head}</div>}
            {g.rows.map((e, k) => {
              if (g.restart && k === 0) rank = 0;
              rank++;
              const { p, r, odds } = e, tc = p.team ? teamColor(p.team) : "#78716c", isOpen = open === r.key, vp = vpOf(p);
              const cut = g.cut && k === g.cut;
              return (
                <div key={r.key} id={`la-award-${r.key}`} className={`border-b border-stone-100 last:border-0 ${cut ? "border-t border-dashed border-t-stone-300" : ""}`}>
                  <div className="relative overflow-hidden">
                    <div className="absolute inset-y-0 left-0 pointer-events-none" style={{ width: `${(odds / max) * 100}%`, backgroundColor: withAlpha(tc, isOpen ? 0.3 : 0.16) }} aria-hidden />
                    <div
                      role="button" tabIndex={0} aria-expanded={isOpen}
                      aria-label={`${p.name} — ${isOpen ? "hide" : "show"} projected line`}
                      onClick={arm.rowClick({ name: p.name, slug: p.slug || null, season: LOOK_AHEAD_SEASON, scope: "regular" }, () => setOpen(isOpen ? null : r.key))}
                      onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); arm.rowClick({ name: p.name, slug: p.slug || null, season: LOOK_AHEAD_SEASON, scope: "regular" }, () => setOpen(isOpen ? null : r.key))(ev); } }}
                      className="relative w-full flex items-center gap-1.5 sm:gap-2 text-[10px] py-1.5 px-1.5 sm:px-2 cursor-pointer"
                    >
                      <span className="w-5 sm:w-6 text-right tabular-nums text-stone-500">{rank}</span>
                      <TeamChip team={p.team} active={isOpen} />
                      <span className="flex-1 min-w-0 flex items-center text-stone-800">
                        <span className="text-stone-400 mr-1 shrink-0" aria-hidden>{isOpen ? "▾" : "▸"}</span>
                        <Name name={p.name} className={arm.nameClass({ name: p.name, slug: p.slug || null })} />
                        {p.injury && <span className="ml-1 shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 border border-red-300 text-red-700 bg-red-50">INJ</span>}
                      </span>
                      <span className={`w-10 text-right tabular-nums ${sortKey === "odds" ? "font-bold text-stone-900" : "text-stone-700"}`}>{pct(odds)}</span>
                      {cfg.improvers ? (() => {
                        const pre = mipExpected(p), now = mipNowOf(p);
                        const [bestSeason, best] = p.best || [], bar = mipBar(pre, best);
                        // The higher of the two is the bar; the other steps back.
                        const barCls = (v) => (v !== bar ? "text-stone-400" : v < 0 ? "text-red-600" : "text-stone-700");
                        return <>
                          <span className={`w-11 text-right tabular-nums ${strong("proj")} ${barCls(pre)}`}>{fmtSigned(pre)}</span>
                          <span className={`w-11 text-right tabular-nums leading-tight ${strong("best")} ${best == null ? "text-stone-400" : barCls(best)}`}>
                            {best == null ? "–" : <>{fmtSigned(best)}<span className="block text-[8px] text-stone-400">{bestSeason}</span></>}
                          </span>
                          <span className={`w-11 text-right tabular-nums ${strong("va")} ${now != null && now < 0 ? "text-red-600" : now != null && now > bar ? "text-emerald-700" : "text-stone-700"}`}>{now == null ? "–" : fmtSigned(now)}</span>
                        </>;
                      })() : <>
                        <span className={`${vaCol} text-right tabular-nums ${strong("va")} ${vp < 0 ? "text-red-600" : sortKey === "va" ? "text-stone-900" : "text-stone-700"}`}>{gOf(p) ? fmtSigned(vp / gOf(p)) : "–"}</span>
                        <span className={`w-11 text-right tabular-nums ${sortKey === "g" ? "font-bold text-stone-900" : "text-stone-500"}`}>{gOf(p)}</span>
                      </>}
                    </div>
                  </div>
                  {isOpen && (cfg.improvers
                    ? <PreseasonLine p={p} sim={r} lga={lgaPre} pool={pool} />
                    : soFar ? <SoFarLine p={p} sim={r} lga={lga} allStar={odds} />
                    : <ProjectedLine p={p} sim={r} lga={lga} allStar={cur === "allstar" ? odds : null} />)}
                </div>
              );
            })}
          </div>
        ))}
        {!groups.some((g) => g.rows.length) && <div className="px-3 py-3 text-[10px] italic text-stone-400">No projected {cur === "roy" ? "rookies" : "players"} yet.</div>}
      </div>
    </div>
  );
}


// VA+ on the scale the page is showing: the shown VA (LG AVG or USG-ADJ)
// plus defense, this season's so far and projected for the rest.
const vaPlusShown = (p) => p.vaShown + (defenseVa(p) ?? 0);

// One projected player: the bar, the line, and — tapped — the projected
// season beside the one it grew from. Shared by the leaders table and the
// roster each standings row drops open.
function LeaderRow({ p, rank, maxAbs, lga, sim, isOpen, onToggle, activeTeam = null, onTeam = null, withVaPlus = false, starter = false, nameClass = "" }) {
  const tc = p.team ? teamColor(p.team) : "#78716c";
  // In a team's roster the bar and the order are VA+ — VA plus projected
  // defense, the number the standings are built from — and the team chip,
  // the same on every row, gives its room to the VA+ column; the five named on
// the standings row (`starter`) are in bold.
  const vp = vaPlusShown(p);
  const barVal = withVaPlus ? vp : p.vaShown;
  return (
    <div className="border-b border-stone-100 last:border-0">
      <div className="relative overflow-hidden">
        <div
          className="absolute inset-y-0 left-0 pointer-events-none"
          style={{ width: `${(Math.abs(barVal) / maxAbs) * 100}%`, backgroundColor: barVal >= 0 ? withAlpha(tc, 0.16) : withAlpha("#dc2626", 0.1) }}
          aria-hidden
        />
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          aria-label={`${p.name} — ${isOpen ? "hide" : "show"} projected line`}
          onClick={onToggle}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}
          className={`relative w-full flex items-center gap-1.5 sm:gap-2 text-[10px] py-1.5 px-1.5 sm:px-2 text-left cursor-pointer ${isOpen ? "bg-stone-100/60" : ""}`}
        >
          <span className="w-5 sm:w-6 text-right tabular-nums text-stone-500">{rank}</span>
          {!withVaPlus && <TeamChip team={p.team} active={activeTeam === p.team} onClick={onTeam && p.team ? (e) => { e.stopPropagation(); onTeam(p.team); } : undefined} />}
          <span className="flex-1 min-w-0 flex items-center text-stone-800">
            <span className="text-stone-400 mr-1 shrink-0" aria-hidden>{isOpen ? "▾" : "▸"}</span>
            {starter ? <span className="font-bold min-w-0"><Name name={p.name} className={nameClass} /></span> : <Name name={p.name} className={nameClass} />}
            {p.rookie && <span className="ml-1 shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 border border-amber-400 text-amber-700 bg-amber-50">R</span>}
            {p.injury && <span title={`${p.injury.injury} — ${injuryText(p.injury)}`} className="ml-1 shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 border border-red-300 text-red-700 bg-red-50">INJ</span>}
          </span>
          <span className="w-6 text-right tabular-nums text-stone-500">{p.row.g}</span>
          <span className={`w-12 text-right tabular-nums ${withVaPlus ? "text-stone-600" : "font-bold"} ${p.vaShown < 0 ? "text-red-600" : withVaPlus ? "" : "text-stone-900"}`}>{fmt1(p.vaShown)}</span>
          {withVaPlus && <span className={`w-12 text-right tabular-nums font-bold ${vp < 0 ? "text-red-600" : "text-stone-900"}`}>{fmt1(vp)}</span>}
          <span className="w-10 text-right tabular-nums text-stone-700">{fmtNum((withVaPlus ? vp : p.vaShown) / p.row.g, 2)}</span>
        </div>
      </div>
      {isOpen && <ProjectedLine p={p} sim={sim} lga={lga} />}
    </div>
  );
}


// The MIP board's expanded row: the same card on the preseason projection, the
// number the board measures a player against, with no game of this season in
// it, priced on the league it was projected in. The range is drawn the way it was before opening night; the award odds
// stay today's, as on their boards.
function PreseasonLine({ p, sim, lga, pool }) {
  const pre = useMemo(() => preseasonView(p), [p]);
  const range = useMemo(() => (pre && pool
    ? simulateAwards([{ key: p.slug, g: pre.row.g, va: pre.va, mpg: pre.mpg }], { a: 0 }, pool, { sims: SIMS })[0] : null), [p, pre, pool]);
  if (!pre) return <ProjectedLine p={p} sim={sim} lga={lga} />;
  return <ProjectedLine p={{ ...pre, vaShown: valueAdd(pre.row, lga) }} lga={lga} label="’27 preseason"
    sim={{ ...sim, hist: range?.hist, va20: range?.va20, va80: range?.va80 }} />;
}

// The All-Star board's expanded row: the same card on the games the odds read,
// with the projection, its range and its team context left off.
function SoFarLine({ p, sim, lga, allStar }) {
  const row = p.picks?.row || p.ytd;
  if (!(row?.g > 0)) return <ProjectedLine p={p} sim={sim} lga={lga} allStar={allStar} />;
  const view = { ...p, row, va: p.picks.va, vaShown: valueAdd(row, lga), dpm: playedDpm(p), ytd: null, rest: null, pool: null, solo: null };
  return <ProjectedLine p={view} sim={{ ...sim, hist: null }} lga={lga} allStar={allStar} soFar label={`’27 so far · ${row.g} G`} />;
}

// The expanded row: the projected per-game line beside the season it grew
// from, and the 80% range of the simulated VA.
// `allStar` is the All-Star board's own odds, so the card under a row matches
// the row; elsewhere it follows the board's 12 / 12 or 24 choice.
function ProjectedLine({ p, sim, lga, allStar = null, soFar = false, label = "’27 proj" }) {
  const L = p.last;
  const line = (r, g) => [
    ["MIN", r.mp / g], ["PTS", r.pts / g], ["REB", (r.drb + r.orb) / g], ["AST", r.ast / g],
    ["STL", r.stl / g], ["BLK", r.blk / g], ["TOV", r.tov / g],
    ["FG%", r.fga > 0 ? (100 * r.fgm) / r.fga : NaN], ["3P%", r.tpa > 0 ? (100 * r.tpm) / r.tpa : NaN], ["FT%", r.fta > 0 ? (100 * r.ftm) / r.fta : NaN],
  ];
  const proj = line(p.row, p.row.g), last = L ? line(L, L.g) : null;
  const ytd = p.ytd?.g > 0 ? line(p.ytd, p.ytd.g) : null;
  return (
    <div className="px-2 sm:px-3 py-2 bg-stone-50 border-t border-stone-200">
      <div className="overflow-x-auto no-scrollbar">
        <table className="w-full text-[9px] tabular-nums">
          <thead>
            <tr className="text-stone-400 uppercase tracking-wider">
              <th className="text-left font-normal pr-1"></th>
              {proj.map(([k]) => <th key={k} className="text-right font-normal px-1">{k}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr className="font-bold text-stone-900">
              <td className="text-left pr-1 whitespace-nowrap">{label}</td>
              {proj.map(([k, v]) => <td key={k} className="text-right px-1">{fmt1(v)}</td>)}
            </tr>
            {ytd && (
              <tr className="text-stone-700">
                <td className="text-left pr-1 whitespace-nowrap" title={`${p.ytd.g} games so far, ${fmt1(p.ytdVa)} VA`}>’27 so far · {p.ytd.g} G</td>
                {ytd.map(([k, v]) => <td key={k} className="text-right px-1">{fmt1(v)}</td>)}
              </tr>
            )}
            {L && (
              <tr className="text-stone-500">
                <td className="text-left pr-1 whitespace-nowrap">’{L.season.slice(5)} {L.college ? <span title={L.team}>NCAA</span> : L.team}</td>
                {last.map(([k, v]) => <td key={k} className="text-right px-1">{fmt1(v)}</td>)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Cards p={p} sim={sim} lga={lga} allStar={allStar} soFar={soFar} />
      {/* Every season the projection grew from, each a tap from its card. */}
      <SeasonTiles slug={p.slug} name={p.name} />
    </div>
  );
}


// The notes under the line, one short card each: a tag that says what the
// card is about and a few words on what it did to the projection. The long
// version of each lives in the card's tooltip. Each card is a player row tall
// and grows to fill its line, content centred, so the rows run edge to edge.
function Card({ tag, tagClass = "", tagStyle, tag2 = null, tag2Class = "", title, tight = false, className = "", onClick = null, children }) {
  const Tag = onClick ? "button" : "span";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick || undefined} title={title} className={`${className} ${onClick ? "hover:bg-stone-100 cursor-pointer" : ""} flex items-center justify-center min-h-8 border border-stone-200 bg-white py-1 text-[10px] text-stone-600 tabular-nums whitespace-nowrap ${tight ? "flex-1 min-w-0 gap-1 px-1" : "flex-auto gap-1.5 px-2"}`}>
      <span style={tagStyle} className={`text-[9px] font-bold uppercase px-1 py-0.5 border ${tight ? "tracking-normal" : "tracking-wider"} ${tagClass}`}>{tag}</span>
      {tag2 && <span className={`-ml-0.5 text-[9px] font-bold uppercase px-1 py-0.5 border tracking-wider ${tag2Class}`}>{tag2}</span>}
      <span>{children}</span>
    </Tag>
  );
}

const TAG = {
  red: "border-red-300 text-red-700 bg-red-50",
  amber: "border-amber-400 text-amber-700 bg-amber-50",
  stone: "border-stone-300 text-stone-600 bg-stone-50",
  green: "border-emerald-300 text-emerald-700 bg-emerald-50",
};
const signed = (x, d = 1) => `${x >= 0 ? "+" : "−"}${fmtNum(Math.abs(x), d)}`;
// The last day the season so far covers; a night still being played reads
// as its games final so far.
const throughLabel = (ins) => `${shortDate(ins.through)}${ins.partial ? " (final games so far)" : ""}`;
const shortDate = (s) => new Date(`${s}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// A season with at least the awards' 65 games counts as a healthy one.
const HEALTHY_G = 65;
const CONTEXT_LABEL = { min: "MIN", usg: "USG", ast: "AST", drb: "DRB", orb: "ORB" };
const CONTEXT_LONG = { min: "minutes", usg: "shots & turnovers", ast: "assists", drb: "def. rebounds", orb: "off. rebounds" };

// An injury in the games it still costs, which is what the estimate beside it
// takes off. Once the return date has passed, the games missed so far.
function injuryText(inj) {
  if (inj.out) return "out for the season";
  if (!inj.toMiss) return `missed ${inj.missedSoFar} G so far`;
  return `OUT ~ ${inj.toMiss} G${inj.return ? ` · Ret. ${shortDate(inj.return)}` : ""}`;
}

function Cards({ p, sim, lga, allStar = null, soFar = false }) {
  const split = useAllStarSplit();
  const nav = useContext(AwardGo);
  const L = p.last, inj = p.injury;
  // What sharing a roster did: every pooled resource, biggest move first, and
  // the VA it cost or added against the player projected alone.
  const moved = p.pool && p.solo ? Object.entries(p.pool).sort(([, a], [, b]) => Math.abs(b - 1) - Math.abs(a - 1)) : [];
  // In season the line has moved off the preseason one, so what the roster
  // did is read off the preseason projection, where it was applied.
  const dva = moved.length ? (p.contextVa ?? p.vaShown - valueAdd(p.solo, lga)) : null;
  const ctxPct = (f) => { const x = (f - 1) * 100; return `${signed(x, Math.abs(x) < 1 && x !== 0 ? 1 : 0)}%`; };
  // A rookie has no NBA defense to project from, so until he has a D Rating of
  // his own he's taken as average: VA+ is his VA, defense zero.
  const dv = defenseVa(p), def = p.row.mp > 0 && (dv != null || p.rookie) ? dv ?? 0 : null;
  const tc = p.team ? teamColor(p.team) : "#78716c";
  // Every VA on a card is per game, like the VA/G column; totals are in the tooltips.
  const g = p.row.g;
  // Every player's status card carries the games the projection expects.
  // On the All-Star board, the games played out of his team's.
  const est = soFar ? `${g} of ${p.picks.teamGames} G` : `est. ${g} G`;
  const vpTot = def != null ? p.va + def : null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {/* The team context on the left, two cards tall — the team centred, its
          resources listed down (scrolling when there are more than fit) — with
          VA+ and what the roster did stacked beside it. */}
      {moved.length > 0 ? (
        <div className="basis-full grid grid-cols-[minmax(6.5rem,auto)_1fr] gap-1">
          <div title={`Team context on ${p.team}: ${moved.map(([k, f]) => `${CONTEXT_LONG[k]} ${ctxPct(f)}`).join(", ")}`}
            className="row-span-2 h-[4.25rem] flex flex-col items-center justify-center gap-1 border border-stone-200 bg-white px-2 py-0.5 text-[10px] text-stone-600 tabular-nums">
            <span style={{ backgroundColor: withAlpha(tc, 0.14), color: p.team ? teamInk(p.team) : tc, borderColor: withAlpha(tc, 0.4) }} className="shrink-0 text-[9px] font-bold uppercase tracking-wider px-1 py-0.5 border">{p.team}</span>
            {/* Exactly three lines tall, the rest a scroll away, snapping a line at a time. */}
            <span className="w-full h-[3.6em] overflow-y-auto no-scrollbar snap-y snap-mandatory leading-[1.2] text-center">
              {moved.map(([k, f]) => <span key={k} className="block snap-start whitespace-nowrap">{ctxPct(f)} {CONTEXT_LABEL[k]}</span>)}
            </span>
          </div>
          {def != null && <Defense def={def} g={g} vpTot={vpTot} rookie={dv == null} />}
          {/* No projected defense (a rookie): the situation fills both rows. */}
          <Situation dva={dva} g={g} className={def != null ? "" : "row-span-2"} />
        </div>
      ) : def != null && <Defense def={def} g={g} vpTot={vpTot} rookie={dv == null} />}
      {sim?.hist && <Spread sim={sim} g={g} tc={tc} />}
      {(sim || p.mip > 0) && (() => {
        const odds = [["MVP", sim?.mvp], ["MIP", p.mip], ["ROY", p.rookie ? sim?.roy : 0], ["All-NBA", sim?.allNba], ["All-Star", allStar ?? (split ? sim?.allStarConf : sim?.allStar)]].filter(([, x]) => x > 0.005);
        return odds.length > 0 && (
          // One quiet strip: each award a muted label over its odds, split by
          // hairlines — a tap opens that award's board when the player is on it.
          <div className="basis-full flex divide-x divide-stone-200 border border-stone-200 bg-white">
            {odds.map(([k, x]) => {
              const award = AWARD_KEY[k];
              const go = nav?.boards?.[boardKey(award, split)]?.listed.has(p.slug) ? () => nav.go(award, p.slug) : null;
              const Tag = go ? "button" : "span";
              return (
                <Tag key={k} type={go ? "button" : undefined} onClick={go || undefined}
                  title={go ? `Open the ${k} board` : `${k} odds`}
                  className={`flex-1 min-w-0 flex flex-col items-center py-1 tabular-nums ${go ? "hover:bg-stone-100 cursor-pointer" : ""}`}>
                  <span className="text-[8px] uppercase tracking-wider text-stone-400 truncate max-w-full">{k}</span>
                  <span className="text-[11px] font-semibold text-stone-800">{pct(x)}</span>
                </Tag>
              );
            })}
          </div>
        );
      })()}
      {/* Who the player is coming in as — rookie, injured, back from a lost
          season — together on one row at the bottom, wrapping only if they must. */}
      {(p.rookie || inj || L) && (
        <div className="basis-full flex flex-wrap gap-1 [&>*]:px-1.5 [&>*]:gap-1">
          {p.rookie && (
            <Card tag="R" tagClass={TAG.amber} title={p.model === "profile"
              ? `Minutes and games from the draft slot, each stat from the slot and ${L.g} games at ${L.team}`
              : p.model === "pick" ? "Projected from the draft slot"
              : `Projected from ${L.g} games at ${L.team} — undrafted, so there’s no pick to go on`}>
              {p.pick ? `Rookie, scaled to avg No. ${p.pick} pick` : "Rookie, undrafted"} · {est}
            </Card>
          )}
          {/* Last season's health, with the estimated games; an injury now joins
              it on the same card. A rookie's injury, with no last season, stands alone. */}
          {(() => {
            const injText = inj && injuryText(inj);
            const injTitle = inj && `${inj.injury} — projected for ${inj.healthyG} games (${fmt1(inj.healthyVa)} VA) before the season if healthy${inj.note ? ` · ${inj.note}` : ""}${inj.asOf ? ` (as of ${fmtDate(inj.asOf)})` : ""}`;
            const health = p.rookie ? null
              : p.missedLast ? { tag: "Out ’26", cls: TAG.red, text: "from prior years", title: "Missed all of 2025-26 — projected from earlier seasons, with the drop full-season returners have historically shown" }
              : p.lostLast ? { tag: "Hurt ’26", cls: TAG.red, text: "assumes a healthy year", title: "Last season cut short by injury — minutes and games projected from the healthy seasons before it" }
              : L && L.g >= HEALTHY_G ? { tag: "Healthy ’26", cls: TAG.green, text: null, title: `${L.g} games last season` }
              : L ? { tag: `’26 · ${L.g} G`, cls: TAG.stone, text: null, title: `${L.g} games last season — not a lost season, so projected from it as usual` }
              : null;
            if (!health) return inj && <Card tag="INJ" tagClass={TAG.red} title={injTitle}>{injText}</Card>;
            return (
              <Card tag={health.tag} tagClass={health.cls} tag2={inj ? "INJ" : null} tag2Class={TAG.red}
                title={inj ? `${health.title} · ${injTitle}` : health.title}>
                {[inj ? injText : health.text, est].filter(Boolean).join(" · ")}
              </Card>
            );
          })()}
        </div>
      )}
    </div>
  );
}


// What the roster did to the player, against them projected alone. The arrow
// stays small and uncoloured: the number carries it.
function Situation({ dva, g, className = "" }) {
  return (
    <Card className={className} tag={dva >= 0 ? "▲" : "▼"} tagClass={`${TAG.stone} !text-[7px] !px-0.5 !py-0 leading-none`} title={`${signed(dva)} VA over the season on this roster vs. the same player projected alone`}>
      <span className={`font-semibold ${dva < 0 ? "text-red-600" : "text-stone-700"}`}>{signed(dva / g, 2)} VA/G</span> {dva >= 0 ? "better" : "worse"} situation
    </Card>
  );
}

// VA+ per game, with the defense that takes VA there beside it.
function Defense({ def, g, vpTot, rookie = false }) {
  return (
    <Card tag="VA+" tagClass={TAG.stone} title={rookie
      ? "VA+ per game: a rookie has no NBA defense to project from, so it's taken as average and VA+ is their VA"
      : `VA+ per game: VA plus defense, this season’s D Rating for games played and projected for games left (${signed(def)} VA over the season, ${fmt1(vpTot)} VA+)`}>
      <span className="font-semibold text-stone-700">{fmtNum(vpTot / g, 1)}</span> (Def: {rookie ? "avg" : <span className={def < 0 ? "text-red-600" : ""}>{signed(def / g, 2)}</span>})
    </Card>
  );
}

// The simulated season's VA/G as a histogram, its middle 60% — 20th to 80th
// percentile — drawn in the team's colour with the two ends named either side.
function Spread({ sim, g, tc }) {
  const { lo, hi, counts } = sim.hist, w = (hi - lo) / counts.length;
  const top = Math.max(1e-9, ...counts);
  const end = (label, x) => (
    <span className="flex flex-col items-center leading-none shrink-0">
      <span className="text-[7px] uppercase tracking-wider text-stone-400">{label}</span>
      <span className="mt-0.5 font-semibold text-stone-700">{fmtNum(x / g, 2)}</span>
    </span>
  );
  return (
    <span title={`60% of simulated seasons land between ${fmtNum(sim.va20 / g, 2)} and ${fmtNum(sim.va80 / g, 2)} VA/G (20th to 80th percentile, ${fmtNum(sim.va20)}–${fmtNum(sim.va80)} VA over the ${g} projected games)`}
      className="basis-full flex items-center gap-2 min-h-8 border border-stone-200 bg-white px-2 py-1 text-[10px] tabular-nums">
      {end("20th", sim.va20)}
      <span className="flex-1 flex items-end gap-px h-5" aria-hidden>
        {counts.map((c, i) => {
          const mid = lo + (i + 0.5) * w, inside = mid >= sim.va20 && mid <= sim.va80;
          return <span key={i} className="flex-1" style={{ height: `${Math.max(4, (c / top) * 100)}%`, backgroundColor: withAlpha(inside ? tc : "#a8a29e", inside ? 0.7 : 0.35) }} />;
        })}
      </span>
      {end("80th", sim.va80)}
      <span className="text-stone-400 shrink-0">VA/G</span>
    </span>
  );
}


// How the season so far moves the projection (lib/in-season.js), with the
// fitted weights in plain words.
function InSeasonMethod({ ins }) {
  const m = ins.model, r = m.report || {};
  const seasons = m.seasons?.length ? `${m.seasons[0]} through ${m.seasons.at(-1)}` : "past seasons";
  const cut = (k) => (r[k] ? `${Math.round(r[k].vsPreseason * 100)}%` : "–");
  return (
    <p><span className="font-semibold text-stone-800">The season so far.</span> Through {fmtDate(ins.through)}{ins.partial ? "’s games final so far" : ""} ({ins.games} games), every projection is updated with what has actually happened — each game as soon as ESPN has it final, the page re-read every quarter hour. Each piece of the line mixes the preseason number with the season so far, the preseason counting as a fitted amount of evidence: about {m.rate.fg2a} minutes for how often a player shoots, {m.rate.ast} for assists, {m.rate.drb} for defensive rebounds and {m.rate.stl} for steals; {m.pct.tp} attempts for 3P%, {m.pct.fg2} for 2P% and {m.pct.ft} for FT%; {m.mpg} games for minutes per game and {m.avail} team games for availability. So a hot week moves a player’s role and shot volume quickly and their shooting slowly — which is what past seasons say happens. The VA already earned is banked; only the games left are projected, and the simulated awards draw only those, with the range narrowing as the games come in. Each team’s wins are its record plus the rest of its schedule, played at the preseason read mixed with its point margin so far — the preseason read counting as {Math.round(m.team.W)} games of margin, from the wins model’s own miss. The weights were fit on {seasons}, cut at checkpoints from 5 to 70 games, by how well each mix predicted the rest of that season: the shot rates’ errors drop by {cut("fg2a")} on the preseason projection alone, minutes by {cut("mpg")}.</p>
  );
}

function Method({ data }) {
  const m = data.mvp;
  return (
    <div className="px-3 pb-3 text-[10px] text-stone-600 leading-relaxed space-y-2">
      <p><span className="font-semibold text-stone-800">The line.</span> Each player’s box score is projected in pieces — per-minute shot attempts, assists, steals, blocks, turnovers and rebounds; 2P%, 3P% and FT%; minutes per game; and games played — and rebuilt into a season line. Points come from the projected shots and percentages, never on their own.</p>
      <p><span className="font-semibold text-stone-800">The time series.</span> Every rate and percentage is a weighted average of the last three seasons (each counting a fitted fraction of the one after it, and weighted by its minutes or attempts), shrunk toward the player’s position by a fitted number of phantom minutes or attempts, then aged along a curve fit by career stage. Minutes and games are a regression on the last five seasons, which treats a season lost to injury (under half the schedule at starter minutes) as an injury rather than as the new normal: the healthy seasons around it stand in for it, and a fitted adjustment prices in the risk of getting hurt again. Repeated lost seasons count against a player. Every constant was fit on {data.base === "2025-26" ? "1985-86 through 2025-26" : `seasons through ${data.base}`}, judged on how well it predicted the next season.</p>
      <p><span className="font-semibold text-stone-800">The team context.</span> A team only has so much to share — 240 minutes a night, one shot or turnover per possession, assists off its own baskets, and its share of the rebounds. So once players are placed on their current rosters, each of those is pooled: a roster projected to play more minutes than a typical team, or to use possessions, assist or rebound at a hotter rate per minute, has every player’s share scaled back toward the league’s norm (and a thin roster’s scaled up). How hard each resource pools was fit on how players actually did on the rosters they played for since 1995-96 — usage pools the most, and a team’s heaviest user gives up the least of it, while rebounds pool only lightly. Who takes the possessions that remain is split by each player’s own projected volume raised to a fitted power slightly above one, so stars draw a little more than their proportion — a rank-based curve (best player X shots, second fewer, and so on) was tested against it and fit the data clearly worse. On held-out 2025-26, it cut the usage error for players on new teams by about 5% and the assist error by 3%.</p>
      {data.params?.rookie && (() => {
        const b = data.params.rookie.backtest || {}, L = b.lottery || {};
        return (
          <p><span className="font-semibold text-stone-800">The rookies.</span> A drafted rookie is projected from the pick — the strongest public signal of the role a rookie walks into — with every piece of the line (minutes, games, each per-minute rate and percentage) fit on how past rookies at that slot played. The college season was tested on top of it, translated stat by stat and adjusted for years in college, and it made the projections worse: the pick already carries what scouts saw in that season. College stats are used only for undrafted rookies, where there is no pick — and there they predict little.{b.players ? ` Projecting each rookie class from a fit on the others, it correlated ${fmtNum(b.corr, 2)} with what ${b.players} rookies actually did, missing by ${Math.round(b.mae)} VA on average against ${Math.round(b.maeNaive)} for “every rookie is average”${L.players >= 10 ? `; for lottery picks, ${Math.round(L.mae)} against ${Math.round(L.maeNaive)}` : ""}. Rookie seasons are the least predictable on the page, and their simulated ranges are drawn from rookie misses to match.` : ""}</p>
        );
      })()}
      {data.wins && (
        <p><span className="font-semibold text-stone-800">The standings.</span> A team’s wins come from its players’ projected VA+ — VA after the team context, plus a projection of each player’s defense — taken best to worst with each player counting {Math.round(data.wins.rho * 100)}% of the one ahead, and from the record it’s coming off, which carries coaching, system and health that rosters can’t. It was fit on every season since 1990-91, each roster projected from what was known the summer before: it misses by {fmtNum(data.wins.rmseWins, 1)} wins on average, against {fmtNum(data.wins.rmseLastRecord, 1)} for last season’s record alone and {fmtNum(data.wins.rmseConstant, 1)} for calling every team 41–41. VA+ beat plain VA and USG-ADJ VA, the gentle decay beat a top-eight sum and a free weight per rank, and offense and defense, fit separately, came out weighted alike. The dashed lines mark the sixth and tenth seeds.</p>
      )}
      {data.inSeason && <InSeasonMethod ins={data.inSeason} />}
      <p><span className="font-semibold text-stone-800">The price.</span> The projected line is scored with the same Value Added formula as every other season here, against the {data.inSeason ? `${LOOK_AHEAD_SEASON} league so far (the preseason line against ${data.base}’s)` : `${data.base} league`}.</p>
      <p><span className="font-semibold text-stone-800">The awards.</span> The same models as the Awards tab, run on the projected season. Each simulated season draws every player’s miss from the real misses this projection made in past seasons — per-game VA and games missed together — and then draws each ballot from the player’s VA+{data.inSeason ? " (defense from this season’s D Rating in the games played, projected for the games left)" : ""}: MVP from a logit on VA+, fit on {data.awardModels ? "every winner since 1980-81" : `all ${m.seasons} winners since 1980-81 (on plain VA)`}, with the 65-game rule; All-NBA odds as the share of seasons in the top fifteen of that ballot (the three teams themselves are in order of projected VA+ per game, among players who can still reach {AWARD_MIN_GAMES} games){data.awardModels ? <>; and Rookie of the Year among the projected rookies from VA+ and minutes per game, each fit on the real picks. All-Star odds are not simulated and project nothing: they read VA+ in the games played so far, per game the player’s team has played, on a logit fit on 25 real rosters at the same point of those seasons, for {ALL_STAR_PLACES / 2} places in each conference. A missed game counts as zero, and games after the picks (about {fmtDate(ALL_STAR_PICKS[LOOK_AHEAD_SEASON].through)}) won’t count. The All-Star board is in order of VA+ per game so far, among players who can still reach {AWARD_MIN_GAMES} games; the league sets no such minimum for All-Stars, and it is used here to keep a hot few games off the top</> : ""}.{data.awardModels?.mip
        ? data.inSeason
          ? <> Most Improved is not simulated: it is the Awards tab’s model on the season as it stands — each returning player’s VA per game in the games actually played (plain VA, as that model was fit) against a bar, the higher of the VA per game the preseason projection gave them and the VA per game of their best earlier season (one with at least a quarter the games of that season’s leader), as the ratio (so far + {data.awardModels.mip.floor}) / (bar + {data.awardModels.mip.floor}), among players with at least half the games of the league’s leader so far who can still reach {AWARD_MIN_GAMES} games and are above zero VA. The in-season projection of the games still to come plays no part. Rookies are left out: there is no preseason line to improve on. Fit on every winner since 1985-86, with the projection made the summer before each season.</>
          : <> Most Improved opens once games have been played: it measures the season against this projection, so until then every player is exactly on it.</>
        : null}</p>
      <p><span className="font-semibold text-stone-800">Injuries.</span> A player already reported out is projected for the games left after the expected return: the projected availability applied to what remains of the schedule, at the same per-game line, so someone out until March keeps their rate but loses most of their total. The minutes they give up go to their teammates in the team context. Return dates come from {data.injuries === "live" ? "ESPN’s injury report, read live, and " : ""}reporting collected {data.injuriesAsOf ? `as of ${fmtDate(data.injuriesAsOf)}` : "before the season"} (the newer of the two wins), taking the middle of a reported range; day-to-day listings are left to the projected availability. A player out for the season is off the board and named under their team.</p>
      <p><span className="font-semibold text-stone-800">Blind spots.</span> Career stage is seasons played, not age (the data has no birth dates). Undrafted rookies with no college season in the data aren’t projected. A season lost entirely to injury isn’t one of the outcomes drawn. And the league is assumed to look like {data.base}’s.</p>
      <p className="text-[9px] italic text-stone-400">Fit {data.fittedAt} · npm run fit:projections</p>
    </div>
  );
}
