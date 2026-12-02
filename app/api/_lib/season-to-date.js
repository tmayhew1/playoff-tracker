import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { aliasedName, normalizeName } from "../../lib/format";
import { gamesWithBoxes, playerTotals, teamRecords, wholeDayFinals, withGames } from "../../lib/season-to-date";
import { unbakedGames } from "./unbaked-games";

// The season in progress from its baked box scores (lib/season-to-date.js),
// read off disk: the player totals /api/regular-season serves while
// basketball-reference's table for the season isn't baked, and the games
// /api/projections updates the Look Ahead with.

// Traced into each route that imports this; next.config.js leaves out every
// season but the one in progress, the only one read here.
const DIR = join(process.cwd(), "public", "regular-season-games");
const DATA = join(process.cwd(), "app", "data");
const readJson = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };

const cache = new Map();

// { through, games, players, records } or null when the season isn't baked.
// Cached per index stamp: the bake is part of the deploy, so it only moves
// with a new one.
export async function seasonToDate(season) {
  const index = await readJson(join(DIR, season, "index.json"));
  if (!index?.games?.length) return null;
  const key = `${season}|${index.fetchedAt || index.through}`;
  if (cache.has(key)) return cache.get(key);
  let files = [];
  try { files = (await readdir(join(DIR, season))).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)); } catch { /* none */ }
  const months = (await Promise.all(files.map((f) => readJson(join(DIR, season, f))))).filter(Boolean);
  const games = gamesWithBoxes(index, months);
  const players = await withIds(playerTotals(games), season);
  const out = { season, through: index.through, complete: !!index.complete, games, players, records: teamRecords(games) };
  cache.set(key, out);
  return out;
}

// The season so far with `finals` (_lib/unbaked-games.js, finished games
// only) on top: what /api/projections updates the Look Ahead with, so it moves
// the night a game ends rather than the morning after. `through` becomes the
// last day with a final in it; `baked` keeps the bake's own, and `finals`
// counts the games added.
export async function withFinals(toDate, finals) {
  if (!toDate || toDate.complete) return toDate;
  const games = withGames(toDate.games, finals);
  if (games === toDate.games) return toDate;
  const added = games.length - toDate.games.length;
  const through = games.reduce((m, g) => (g.date > m ? g.date : m), toDate.through);
  return {
    ...toDate, through, baked: toDate.through, finals: added, games,
    players: await withIds(playerTotals(games), toDate.season), records: teamRecords(games),
  };
}

// The baked season so far with every game ESPN has as final since the bake on
// top (and any day the bake has missed) — just the bake when ESPN can't be
// reached. Shared by /api/projections (the Look Ahead) and /api/regular-season
// (the season totals the breakdowns' "Reg. Season Avg" ticks read), so a
// season line never trails the month tables, which load those days live.
// `partial` marks a `through` day whose slate isn't all final yet.
//
// `wholeDays` takes only days whose every game is final, stopping at the first
// that isn't, so `through` stays a clean edge: the leaderboard tops these
// totals up with /api/regular-season/live from the day AFTER `through`, and a
// day half-added here would drop its games still being played from the board.
export async function seasonToDateWithFinals(season, { wholeDays = false } = {}) {
  const toDate = await seasonToDate(season);
  if (!toDate || toDate.complete) return toDate;
  try {
    const { games: finals, pending } = await unbakedGames(season, toDate.through, { finalOnly: true });
    const games = wholeDays ? wholeDayFinals(finals, pending) : finals;
    const out = await withFinals(toDate, games);
    return out === toDate ? toDate : { ...out, partial: pending.includes(out.through) };
  } catch {
    return toDate;
  }
}

// The box scores have names only; basketball-reference's slug and position
// come from the last two baked seasons, by name — a name two players share is
// left without one rather than guessed. Names the two spell differently are
// joined by NAME_ALIASES (lib/format.js). A rookie isn't in those seasons, so
// his slug comes from this season's own shooting bake (BR's shot-distance
// table, which lists everyone who has played); without one his row can't be
// named in a share link or matched to the league index. His position stays
// unknown.
const idsBySeason = new Map();
async function withIds(rows, season) {
  if (!idsBySeason.has(season)) idsBySeason.set(season, idMap(season));
  const byName = await idsBySeason.get(season);
  return rows.map((r) => {
    const id = byName.get(normalizeName(r.name));
    // A name joined only through NAME_ALIASES ("Ronald Holland II") takes
    // basketball-reference's spelling, the one his career goes by.
    const name = id?.name && aliasedName(r.name, id.name) ? id.name : r.name;
    return { ...r, name, slug: id?.slug || null, pos: id?.pos || null };
  });
}

async function idMap(season) {
  const y = Number(season.slice(0, 4));
  const prev = [1, 2].map((k) => `${y - k}-${String((y - k + 1) % 100).padStart(2, "0")}`);
  const byName = new Map();
  for (const s of prev.reverse()) {
    for (const p of (await readJson(join(DATA, `regular-season-${s}.json`)))?.players || []) {
      const k = normalizeName(p.name), cur = byName.get(k);
      byName.set(k, cur && cur.slug !== p.slug && cur.season === s ? { slug: null, pos: null, season: s } : { slug: p.slug, pos: p.pos, name: p.name, season: s });
    }
  }
  const shooting = await readJson(join(DATA, `shooting-${season}.json`));
  const fresh = new Map();
  for (const p of [...(shooting?.rs?.players || []), ...(shooting?.po?.players || [])]) {
    if (!p?.slug || !p.name) continue;
    const k = normalizeName(p.name), cur = fresh.get(k);
    fresh.set(k, cur !== undefined && cur?.slug !== p.slug ? null : { slug: p.slug, name: p.name });
  }
  for (const [k, id] of fresh) {
    if (id && !byName.get(k)?.slug) byName.set(k, { slug: id.slug, pos: null, name: id.name, season });
  }
  return byName;
}
