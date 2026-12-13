// The regular season's Month Averages tables and VA-by-month chart, computed
// once and kept for the session — and, for a baked season, computed ahead of
// time while the page is idle (warmSeason), so tapping a month's averages or a
// player's row shows what is already there instead of fetching and scoring
// then.
//
// Everything is keyed by season and month, and the scored tables also by the
// baseline they were priced against: the USG-ADJ switch gets its own tables,
// and switching back finds the first ones still here.

import { bakedIndex, loadBoxes } from "./baked-games";
import { fetchBakedJson } from "./fetch-cache";
import { monthTotals } from "./regular-season-games";

// A baseline as a cache key: a few hundred characters, and two components
// handed equal baselines as different objects still share one entry.
export const lgaKey = (lga) => JSON.stringify(lga ?? null);

// A small LRU: scored tables are a few hundred KB each, and a long session
// can open many seasons under both modes.
function lru(limit) {
  const m = new Map();
  return {
    get(k) {
      if (!m.has(k)) return undefined;
      const v = m.get(k);
      m.delete(k);
      m.set(k, v);
      return v;
    },
    set(k, v) {
      m.delete(k);
      m.set(k, v);
      while (m.size > limit) m.delete(m.keys().next().value);
    },
    delete: (k) => m.delete(k),
  };
}

// --- Box scores ---------------------------------------------------------------

const boxPromises = new Map(); // season|month -> Promise<boxes>
const boxValues = lru(48);     // season|month -> boxes, once loaded in full

// Keyed by how many games the month holds as well: a month still being
// played gains games as they go final, and a list that has grown since its
// boxes were loaded must load (and score) them again, not hand back the
// table from before tonight's games.
const monthId = (season, month) => `${season}|${month.key}|${month.games?.length ?? ""}`;

// A month's box scores, loaded once for every caller. A load that comes back
// short (a live day that failed) is handed out but not kept, so the next open
// asks again — the requests underneath are cached, so only the lost ones repeat.
export function monthBoxes(season, month, onProgress = () => {}) {
  const id = monthId(season, month);
  const done = boxValues.get(id);
  if (done) return Promise.resolve(done);
  if (!boxPromises.has(id)) {
    boxPromises.set(id, Promise.all([loadBoxes(season, month.games, onProgress, () => false), bakedIndex(season)])
      .then(([boxes, index]) => {
        boxPromises.delete(id);
        // Games the bake knows have no box score anywhere don't count against
        // a month being complete.
        const none = new Set(index?.noBox || []);
        if (boxes.length >= month.games.filter((g) => !none.has(g.gameId)).length) boxValues.set(id, boxes);
        return boxes;
      }, (e) => {
        boxPromises.delete(id);
        throw e;
      }));
  }
  return boxPromises.get(id);
}

// Already-loaded box scores, or null — for a component's first render.
export const peekBoxes = (season, month) => boxValues.get(monthId(season, month)) || null;

// --- Scored tables --------------------------------------------------------------

const rowCache = lru(48); // season|month|lga -> monthTotals rows

// A month's table (lib/regular-season-games.js monthTotals), scored once per
// baseline.
export function monthRows(season, month, boxes, lga) {
  const k = `${monthId(season, month)}|${lgaKey(lga)}`;
  let rows = rowCache.get(k);
  if (!rows) {
    rows = monthTotals(boxes, lga);
    rowCache.set(k, rows);
  }
  return rows;
}

export function peekRows(season, month, lga) {
  return rowCache.get(`${monthId(season, month)}|${lgaKey(lga)}`) || null;
}

// The season's VA per game by month for every player — the open row's
// VA-by-month chart — built from the months' own tables rather than scoring
// the season a second time: { months: [{ key, label }], byName: Map(name ->
// [{ vapg, gp } | null per month]) }, each month with its short label and year.
const monthlyCache = lru(12);
const monthlyKey = (season, allMonths, lga) => `${season}|${allMonths.map((m) => `${m.key}:${m.games?.length ?? ""}`).join(",")}|${lgaKey(lga)}`;

function buildMonthly(season, allMonths, lga) {
  const byName = new Map();
  allMonths.forEach((m, i) => {
    const boxes = peekBoxes(season, m);
    if (!boxes) return;
    for (const r of monthRows(season, m, boxes, lga)) {
      if (!byName.has(r.name)) byName.set(r.name, allMonths.map(() => null));
      byName.get(r.name)[i] = { vapg: r.vapg, gp: r.gp };
    }
  });
  return { months: allMonths.map((m) => ({ key: m.key, label: m.label.slice(0, 3), year: m.key.slice(0, 4) })), byName };
}

export function peekMonthly(season, allMonths, lga) {
  return allMonths?.length ? monthlyCache.get(monthlyKey(season, allMonths, lga)) || null : null;
}

// Loads whatever months aren't in yet (onProgress: { done, total } months),
// then builds the chart's data. Months that can't be loaded chart as empty.
export async function seasonMonthly(season, allMonths, lga, onProgress = () => {}) {
  const k = monthlyKey(season, allMonths, lga);
  const hit = monthlyCache.get(k);
  if (hit) return hit;
  let done = 0;
  onProgress({ done, total: allMonths.length });
  await Promise.all(allMonths.map((m) => monthBoxes(season, m)
    .catch(() => null)
    .then(() => onProgress({ done: ++done, total: allMonths.length }))));
  const out = buildMonthly(season, allMonths, lga);
  monthlyCache.set(k, out);
  return out;
}

// --- A player's recent games ------------------------------------------------------

export const RECENT_GAMES = 10;
// The game counts a recent card's heading cycles through when tapped.
export const RECENT_COUNTS = [10, 15, 20];
const RECENT_MONTHS = 2;

// `iso` (YYYY-MM-DD) less `k` calendar months.
function monthsBefore(iso, k) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - k, d)).toISOString().slice(0, 10);
}

// A player's season read up to his latest games, for an averages row opened
// on them (a category card's "Recent games"), off the months' own tables —
// so only once the season is loaded (seasonMonthly). Each game is
// { date, va, snap, ctx }.
//
// - `recent`: his last ten games (or `count`), wherever they fell — a player
//   back from a long absence reads across it, not just on the games since.
// - `bars`: each month of the season through his latest game, holding all
//   his games that month (a month he sat out is empty). Each is { key,
//   label, year, title, games }; a month's bar drills into that month.
// - `line`: the game-by-game line: the same games, with one empty slot
//   where the two months before the season's latest night (today, for a
//   season still being played) begin, when the games span that edge — the
//   absence shows as a break in the line. `short` says the slot is there.
//
// `through` (a month key) reads the season only as far as that month's end —
// a past month's averages row opens on his last ten as of then. `count` reads
// his last `count` games in place of ten (the heading's 10 / 15 / 20 cycle).
//
// Null when he has no games in the season.
export function recentGames(season, allMonths, lga, name, { today = new Date().toISOString().slice(0, 10), through = null, count = RECENT_GAMES } = {}) {
  const games = [];
  let lastNight = "";
  const upTo = (allMonths || []).filter((m) => !through || m.key <= through);
  for (const m of upTo) {
    for (const g of m.games) if (g.date > lastNight) lastNight = g.date;
    const boxes = peekBoxes(season, m);
    const r = boxes && monthRows(season, m, boxes, lga).find((x) => x.name === name);
    if (!r) continue;
    r.byGame.forEach((snap, i) => {
      const ctx = r.gameContext[i] || {};
      games.push({ date: ctx.date || `${m.key}-00`, va: r.games[i], snap, ctx });
    });
  }
  if (!games.length) return null;
  games.sort((a, b) => a.date.localeCompare(b.date));
  const anchor = today && today < lastNight ? today : lastNight;
  const from = monthsBefore(anchor, RECENT_MONTHS);
  const n = Math.min(count, games.length);
  const recent = games.slice(-n);
  // Where his games cross into the two months: a break in the line, when
  // some of them fall before it and some inside.
  const cut = recent.findIndex((g) => g.date >= from);
  const short = cut > 0;
  const line = short ? [...recent.slice(0, cut), null, ...recent.slice(cut)] : recent;
  const lastMonth = games[games.length - 1].date.slice(0, 7);
  const bars = upTo
    .filter((m) => m.key <= lastMonth)
    .map((m) => ({
      key: m.key,
      label: m.label.slice(0, 3),
      year: m.key.slice(0, 4),
      title: `${m.label} ${m.key.slice(0, 4)}`,
      games: games.filter((g) => g.date.startsWith(m.key)),
    }));
  return { recent, bars, line, short, total: games.length };
}

// The count a recent card's heading moves to when tapped: the next in
// RECENT_COUNTS (wrapping) that would show a different number of games than
// `count` does. `shown(c)` is how many games count `c` shows, so a player with
// 11 games goes 10 -> 11 -> 10, skipping the 20 that would show 11 again.
// `count` itself when no other count shows anything different.
export function nextRecentCount(count, shown) {
  const at = RECENT_COUNTS.indexOf(count);
  const now = shown(count);
  for (let k = 1; k < RECENT_COUNTS.length; k++) {
    const c = RECENT_COUNTS[(at + k) % RECENT_COUNTS.length];
    if (shown(c) !== now) return c;
  }
  return count;
}

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Where a game-by-game line (recentGames' `line`, null for its gap) crosses
// into a new month: { at, label } for each game that opens a month, `at` its
// index in the line, led by the line's first month marked `start` (named, no
// divider). Empty when the line sits in one month. The chart draws a faint
// divider just before each other mark.
export function monthMarks(line) {
  const marks = [];
  let prev = null;
  (line || []).forEach((g, i) => {
    const ym = g?.date?.slice(0, 7);
    if (!ym || ym === prev) return;
    marks.push({ at: i, label: MONTH_ABBR[+ym.slice(5, 7) - 1], ...(prev ? {} : { start: true }) });
    prev = ym;
  });
  return marks.length > 1 ? marks : [];
}

// --- Warming ahead of time ---------------------------------------------------------

const idle = () => new Promise((resolve) => {
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 2000 });
  else setTimeout(resolve, 50);
});

// While the page sits idle: a baked season's box scores, one month at a time,
// each month's table under `lga`, the season chart, and the two payloads a
// player's breakdown asks for (defensive ratings, season totals). Only for a
// baked season — warming an unbaked one would mean hundreds of live requests
// for months nobody opened. Returns a cancel function for the effect that
// started it.
export function warmSeason(season, allMonths, lga) {
  let cancelled = false;
  (async () => {
    const index = await bakedIndex(season);
    if (cancelled || !index || !allMonths?.length) return;
    await idle();
    if (cancelled) return;
    // Small, shared with other tabs, and asked for by the first breakdown.
    fetchBakedJson("/api/def-ratings").catch(() => {});
    fetchBakedJson(`/api/regular-season?season=${season}`).catch(() => {});
    const through = index.complete ? "9999-12-31" : index.through || "";
    for (const m of allMonths) {
      // Months past the bake would go to the live routes: leave those for a tap.
      if (m.games.some((g) => g.date > through)) continue;
      await idle();
      if (cancelled) return;
      const boxes = await monthBoxes(season, m).catch(() => null);
      if (cancelled) return;
      if (!boxes) continue;
      await idle();
      if (cancelled) return;
      monthRows(season, m, boxes, lga);
    }
    await idle();
    if (cancelled) return;
    if (allMonths.every((m) => peekBoxes(season, m))) await seasonMonthly(season, allMonths, lga);
  })().catch(() => {});
  return () => { cancelled = true; };
}
