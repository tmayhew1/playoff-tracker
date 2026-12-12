import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { valueAddParts, lgaForSeason, combinedLga } from "../../scoring";
import { RAW_KEYS, ZONE_SPEC, combineRows, loadRows, norm } from "../_lib/player-rows";
import { seasonToDate } from "../_lib/season-to-date";
import { normalizeName } from "../../lib/format";

export const runtime = "nodejs";

// Cross-season player index. ?scope= selects which games count:
//   playoffs  (default) built from every baked leaderboard-<season>.json
//   regular   built from every baked regular-season-<season>.json
//   combined  per-season merge of both (raw stats summed, VA recomputed)
// Players are joined across seasons by their basketball-reference slug. Older
// bakes sometimes lack a slug; those seasons are merged into the slugged player
// of the same (normalized) name so a player isn't split into two entries. Each
// season carries its raw totals so the UI can render the per-category VA
// breakdown.

const LB_RE = /^leaderboard-(\d{4}-\d{2})\.json$/;
const RS_RE = /^regular-season-(\d{4}-\d{2})\.json$/;
const SHOOTING_RE = /^shooting-(\d{4}-\d{2})\.json$/;
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const r1 = (n) => Math.round((n || 0) * 10) / 10;


// season -> "rs"|"po" -> join key -> flat zone fields, from every baked
// shooting-<season>.json. Loaded once per request and consulted by
// attachZones() for both the LB_RE (playoffs) and RS_RE (regular) row sets.
async function loadZoneMap(dir, files) {
  const map = new Map();
  for (const f of files.filter((f) => SHOOTING_RE.test(f))) {
    let data;
    try {
      data = JSON.parse(await readFile(join(dir, f), "utf8"));
    } catch {
      continue;
    }
    const season = data.season;
    if (!season) continue;
    const bySide = map.get(season) || {};
    for (const side of ["rs", "po"]) {
      const players = data[side]?.players;
      if (!players) continue;
      // A slugged bake line is also indexed by name ("u:", suffix-blind via
      // normalizeName so the box score's "Christian Anderson" finds
      // basketball-reference's "Christian Anderson Jr."; unique names only —
      // a name two lines share is dropped rather than guessed) for
      // rows that have no slug of their own: every rookie's in-season row,
      // since season-to-date takes slugs from the two prior baked seasons and
      // a rookie is in neither. Keyed by slug alone, all of them got no
      // zones — their Scoring/2-Pointers cards fell back to the by-stat form
      // and they sat at zero on every shot-distance board.
      const byKey = new Map(), names = new Map();
      for (const p of players) {
        const flat = {};
        for (const [zk, mk, ak] of ZONE_SPEC) {
          flat[mk] = p[zk]?.fgm || 0;
          flat[ak] = p[zk]?.fga || 0;
        }
        if (p.slug) byKey.set("s:" + p.slug, flat);
        else byKey.set("n:" + norm(p.name || ""), flat);
        const n = normalizeName(p.name);
        names.set(n, names.has(n) ? null : flat);
      }
      for (const [n, flat] of names) if (flat) byKey.set("u:" + n, flat);
      bySide[side] = byKey;
    }
    map.set(season, bySide);
  }
  return map;
}

// Attaches one side's ("rs" or "po") zone fields onto rows in place, joined
// by slug first then normalized name — same join key combineRows() already
// uses. A row with no slug of its own (a rookie's in-season line) may also
// take a slugged bake line by name, when only one bake line has that name.
// Rows with no match (no zone data for that season/player) are left
// untouched; RAW_KEYS' generic `p[k] || 0` summing treats that as zero.
function attachZones(rows, zoneMap, side) {
  for (const { season, p } of rows) {
    const byKey = zoneMap.get(season)?.[side];
    if (!byKey) continue;
    const flat = (p.slug && byKey.get("s:" + p.slug)) || byKey.get("n:" + norm(p.name || ""))
      || (!p.slug && byKey.get("u:" + normalizeName(p.name)));
    if (flat) Object.assign(p, flat);
  }
}


// The season in progress has no regular-season-<season>.json until
// basketball-reference's table is baked; until then its rows are its own
// baked box scores added up (_lib/season-to-date.js), the same totals
// /api/regular-season serves the board — so a card opened from that board
// finds its own season in the index (its rank, its bar in the by-season
// chart) instead of a field of none. `inSeason` ({ season, through }) says
// which night those rows run through, so a client laying tonight's games over
// them (lib/live-lines.js) starts the day after, not wherever another
// payload's bake had got to.
async function inSeasonRows(files) {
  const none = { rows: [], inSeason: null };
  const d = new Date(), y = d.getUTCFullYear(), start = d.getUTCMonth() >= 8 ? y : y - 1;
  const season = `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
  if (files.includes(`regular-season-${season}.json`)) return none;
  const toDate = await seasonToDate(season).catch(() => null);
  if (!toDate || toDate.complete) return none;
  return {
    rows: toDate.players.map(({ teams, last, tg, gs, ...p }) => ({ season, p: { ...p, gp: p.g, partial: true } })),
    inSeason: toDate.through ? { season, through: toDate.through } : null,
  };
}

export async function GET(req) {
  const scopeParam = new URL(req.url).searchParams.get("scope") || "playoffs";
  const scope = ["playoffs", "regular", "combined"].includes(scopeParam) ? scopeParam : "playoffs";

  const dir = join(process.cwd(), "app", "data");
  let files = [];
  try {
    files = await readdir(dir);
  } catch {
    files = [];
  }

  // Pass 1: gather every player-season row for the requested scope, then
  // attach shot-distance zone fields from the matching side ("po" for
  // playoff rows, "rs" for regular-season rows) of each shooting-<season>.json.
  const zoneMap = await loadZoneMap(dir, files);
  let rows, fileCount;
  const { rows: live, inSeason } = scope === "playoffs" ? { rows: [], inSeason: null } : await inSeasonRows(files);
  if (scope === "regular") {
    ({ rows, fileCount } = await loadRows(dir, files, RS_RE));
    rows.push(...live);
    attachZones(rows, zoneMap, "rs");
  } else if (scope === "combined") {
    const lb = await loadRows(dir, files, LB_RE);
    attachZones(lb.rows, zoneMap, "po");
    const rs = await loadRows(dir, files, RS_RE);
    rs.rows.push(...live);
    attachZones(rs.rows, zoneMap, "rs");
    rows = combineRows(lb.rows, rs.rows);
    fileCount = Math.max(lb.fileCount, rs.fileCount);
  } else {
    ({ rows, fileCount } = await loadRows(dir, files, LB_RE));
    attachZones(rows, zoneMap, "po");
  }

  // Playoff bakes carry VA; regular rows need it computed against the season's
  // regular-season baselines.
  //
  // A combined row summed two lines played in two different leagues, so it is
  // scored against the minutes-weighted mix of the two baselines
  // (scoring.js::combinedLga) — which, every per-minute term being linear in
  // its baseline, is exactly the two halves scored separately and added. That
  // keeps this row agreeing with the playoff board about its playoff minutes
  // and with the regular-season board about the rest, and it is the same
  // baseline the Combined leaderboard scores with client-side.
  const vaOf = (season, p) => {
    if (scope === "playoffs") return p.va;
    const lga = scope === "combined" && (p._po || p._rs)
      ? combinedLga(season, p._rs?.mp || 0, p._po?.mp || 0)
      : lgaForSeason(season);
    return valueAddParts(p, lga).va;
  };

  // normalized-name -> slug, from rows that DO have a slug. Lets slug-less rows
  // attach to the right player instead of forming a duplicate keyed by name.
  const nameToSlug = new Map();
  for (const { p } of rows) {
    if (p.slug) {
      const n = norm(p.name);
      if (!nameToSlug.has(n)) nameToSlug.set(n, p.slug);
    }
  }

  const idx = new Map();
  for (const { season, p } of rows) {
    const slug = p.slug || nameToSlug.get(norm(p.name)) || null;
    const key = slug || ("name:" + norm(p.name));
    let e = idx.get(key);
    if (!e) {
      e = { slug, name: p.name, seasons: [] };
      idx.set(key, e);
    }
    // Keep the most recent display name (and a real slug if one shows up).
    if (season > (e._latest || "")) { e.name = p.name; e._latest = season; if (p.slug) e.slug = p.slug; }
    const raw = {};
    for (const k of RAW_KEYS) raw[k] = k === "mp" ? r1(p[k]) : (p[k] || 0);
    const va = vaOf(season, p);
    e.seasons.push({
      season,
      team: p.team,
      gp: p.gp || 0,
      va: r2(va),
      vaPerG: p.gp ? r2(va / p.gp) : 0,
      ...raw,
      // The playoff half of a combined row's minutes. One number, and it is
      // what lets the client rebuild the exact mixed baseline this row was
      // scored against — without it, re-pricing under USG-ADJ would apply the
      // mode's delta at a baseline the row was never measured on (spec §4.8).
      ...(scope === "combined" && p._po?.mp > 0 ? { mpPo: r1(p._po.mp) } : {}),
      // The rest of the playoff half, and the regular-season half's team, so
      // the D Rating can score each half on its own board and add them
      // (lib/defense-math.js::combinedDefHalves). rsTeam differs from team
      // for a player traded before the playoffs (2TM, or another club).
      ...(scope === "combined" && p._po?.mp > 0 ? {
        gpPo: p._po.gp || 0, stlPo: p._po.stl || 0, blkPo: p._po.blk || 0,
        ...(p._rs?.team && p._rs.team !== p.team ? { rsTeam: p._rs.team } : {}),
        ...(p._rs?.stints ? { rsStints: p._rs.stints } : {}),
      } : {}),
      // A traded player's games per team, for the D Rating's games-weighted
      // team line (lib/defense-math.js::stintTeam). Only on 2TM/3TM rows.
      ...(p.stints && !p._po ? { stints: p.stints } : {}),
      // A season still being played: a few games in, its per-game rates are
      // samples, not seasons, and the all-time board keeps them off it.
      ...(p.partial ? { partial: true } : {}),
    });
  }

  const players = [...idx.values()];
  for (const e of players) {
    delete e._latest;
    e.seasons.sort((a, b) => b.va - a.va);
    e.bestVa = e.seasons.length ? e.seasons[0].va : 0;
    e.careerVa = r2(e.seasons.reduce((s, x) => s + x.va, 0));
    e.teams = [...new Set(e.seasons.map((x) => x.team))];
  }
  players.sort((a, b) => b.careerVa - a.careerVa);

  return new Response(JSON.stringify({ scope, players, seasonsIndexed: fileCount, ...(inSeason ? { inSeason } : {}) }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}
