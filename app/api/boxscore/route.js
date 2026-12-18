import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { mapPlayer } from "../_lib/nba-box";
import { fetchEspnBox } from "../_lib/espn-box";

export const runtime = "nodejs";
export const maxDuration = 15;

// Basketball-reference box id: YYYYMMDD + "0" + home tricode. This is what
// the R bake writes into history-<season>.json, so it's the id shape every
// historical series in the app carries. Neither the NBA live CDN nor ESPN
// knows these ids — they must be served from the bakes.
const BR_ID_RE = /^(\d{4})(\d{2})\d{2}0[A-Z]{3}$/;

// Every id the app sends: an NBA game id ("0022600123"), an ESPN event id
// ("401810001") or a basketball-reference one ("202504190DEN"). The id is
// written into the upstream URLs below, so anything else — a "../", a "&" —
// is refused rather than forwarded to the NBA CDN or ESPN as a path or query.
const GAME_ID_RE = /^[0-9A-Za-z]{6,16}$/;

async function readBaked(name) {
  try {
    return JSON.parse(await readFile(join(process.cwd(), "app", "data", name), "utf8"));
  } catch {
    return null;
  }
}

// Reconstruct a full box score for a BR game id from the baked data:
// history-<season>.json pins the matchup + final score, and every player's
// per-game stat line for that gameId lives in leaderboard-<season>.json.
// Season derivation: playoff games always fall in the season's END year
// (Apr-Jun normally, Aug-Oct for the 2020 bubble), so startYear = YYYY - 1.
// Returns null when the id isn't BR-shaped or the season isn't baked, so
// the caller can fall through to the live/ESPN paths.
// One game's quarter lines from periods-<season>.json (compact arrays in the
// file's `cols` order) as full box lines, named from the full-game box by
// slug. Null when the season or game has no quarter split.
const PERIOD_KEY_RE = /^(q[1-4]|ot\d+)$/;
export function periodLines(per, gameId, homeTri, fullPlayers) {
  const g = per?.games?.[gameId];
  const cols = per?.cols;
  if (!g || !Array.isArray(cols)) return null;
  const nameOf = new Map(fullPlayers.filter((p) => p.slug).map((p) => [p.slug, p.name]));
  const out = {};
  for (const [key, lines] of Object.entries(g)) {
    if (!PERIOD_KEY_RE.test(key) || !Array.isArray(lines)) continue;
    const home = [], away = [];
    for (const arr of lines) {
      const r = Object.fromEntries(cols.map((c, i) => [c, arr[i]]));
      const known = nameOf.has(r.id);
      const line = {
        name: known ? nameOf.get(r.id) : r.id,
        slug: known ? r.id : null,
        starter: false,
        oncourt: false,
        mp: r.mp || 0,
        pts: r.pts || 0,
        reb: (r.drb || 0) + (r.orb || 0),
        drb: r.drb || 0,
        orb: r.orb || 0,
        ast: r.ast || 0,
        stl: r.stl || 0,
        blk: r.blk || 0,
        tov: r.tov || 0,
        fgm: r.fgm || 0,
        fga: r.fga || 0,
        tpm: r.tpm || 0,
        tpa: r.tpa || 0,
        ftm: r.ftm || 0,
        fta: r.fta || 0,
        plusMinus: 0,
      };
      if (!(line.mp > 0)) continue;
      (r.team === homeTri ? home : away).push(line);
    }
    out[key] = { home, away };
  }
  return Object.keys(out).length ? out : null;
}

async function bakedBox(gameId) {
  const m = BR_ID_RE.exec(gameId);
  if (!m) return null;
  const startYear = parseInt(m[1], 10) - 1;
  const season = `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
  const [hist, lb, per] = await Promise.all([
    readBaked(`history-${season}.json`),
    readBaked(`leaderboard-${season}.json`),
    readBaked(`periods-${season}.json`),
  ]);
  if (!hist || !lb) return null;
  let game = null;
  for (const s of hist.series || []) {
    game = (s.games || []).find((g) => g.gameId === gameId);
    if (game) break;
  }
  if (!game) return null;
  const homeTri = game.home?.tri, awayTri = game.away?.tri;
  const home = [], away = [];
  for (const p of lb.players || []) {
    if (p.team !== homeTri && p.team !== awayTri) continue;
    const row = (p.games || []).find((g) => g.gameId === gameId);
    if (!row || !(row.mp > 0)) continue;
    const out = {
      name: p.name,
      // Ties the game's quarter lines (periodLines) to this name.
      slug: p.slug || null,
      // The bake carries no starter/on-court info; both only affect
      // styling (bold names, live partitioning) and neither applies to a
      // finished historical game.
      starter: false,
      oncourt: false,
      mp: row.mp || 0,
      pts: row.pts || 0,
      reb: row.reb || 0,
      drb: row.drb || 0,
      orb: row.orb || 0,
      ast: row.ast || 0,
      stl: row.stl || 0,
      blk: row.blk || 0,
      tov: row.tov || 0,
      fgm: row.fgm || 0,
      fga: row.fga || 0,
      tpm: row.tpm || 0,
      tpa: row.tpa || 0,
      ftm: row.ftm || 0,
      fta: row.fta || 0,
      plusMinus: 0,
    };
    (p.team === homeTri ? home : away).push(out);
  }
  if (!home.length && !away.length) return null;
  const periods = periodLines(per, gameId, homeTri, [...home, ...away]);
  return {
    gameId,
    status: "Final",
    gameStatus: 3,
    home: { tri: homeTri, score: game.home?.score ?? 0, players: home },
    away: { tri: awayTri, score: game.away?.score ?? 0, players: away },
    // The game split by quarter (and overtime), when the bake has it
    // (scripts/R/fetch_period_boxes.R): { q1: { home: [...], away: [...] }, ... }
    // in the same line shape as the full box. Absent for a game
    // basketball-reference doesn't split, so no quarter view is offered.
    ...(periods ? { periods } : {}),
    source: "bake",
    fetchedAt: new Date().toISOString(),
  };
}

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.nba.com/",
  Origin: "https://www.nba.com",
};

async function fetchJson(url, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: HEADERS, signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const gameId = searchParams.get("gameId");
  const src = searchParams.get("src"); // "espn" -> skip the live-CDN attempt
  // The Live tab's in-progress games: still changing, so never cached long.
  const live = searchParams.get("live") === "1";
  if (!gameId || !GAME_ID_RE.test(gameId)) return Response.json({ error: "valid gameId required" }, { status: 400 });
  let body = null;
  let liveCache = true;

  // Bake-first: basketball-reference ids (everything the historical bakes
  // emit) are answered entirely from app/data — the NBA CDN and ESPN would
  // both 404 on them anyway.
  const baked = await bakedBox(gameId);
  if (baked) {
    return new Response(JSON.stringify(baked), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  }

  if (src === "espn") {
    // Historical games are ESPN ids; the CDN always 404s for them, so the
    // detour just adds ~5s of latency per game. Go straight to ESPN.
    try {
      body = await fetchEspnBox(gameId);
      liveCache = false;
    } catch (e) {
      return Response.json({ error: `espn: ${e.message}` }, { status: 502 });
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": live
          ? "public, s-maxage=20, stale-while-revalidate=60"
          : "public, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  }

  try {
    const url = `https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${gameId}.json`;
    const data = await fetchJson(url, 5000);
    const game = data?.game;
    if (!game) throw new Error("no game in response");
    body = {
      gameId,
      status: game.gameStatusText,
      gameStatus: game.gameStatus,
      // The box's own moment, so a live card can show the clock its stat
      // lines are from (syncedGame in components/boxscore.js).
      period: game.period ?? null,
      gameClock: game.gameClock || "",
      home: {
        tri: game.homeTeam?.teamTricode,
        score: game.homeTeam?.score ?? 0,
        players: (game.homeTeam?.players || []).map(mapPlayer),
      },
      away: {
        tri: game.awayTeam?.teamTricode,
        score: game.awayTeam?.score ?? 0,
        players: (game.awayTeam?.players || []).map(mapPlayer),
      },
      fetchedAt: new Date().toISOString(),
    };
  } catch (e) {
    // Old game: live CDN 404s. Fall back to ESPN (NBA blocks server-side
    // historical requests). gameId is then an ESPN event id.
    try {
      body = await fetchEspnBox(gameId);
      liveCache = false;
    } catch (e2) {
      return Response.json({ error: `${e.message} / ${e2.message}` }, { status: 502 });
    }
  }
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      // Historical box scores are immutable — cache them for a day.
      "Cache-Control": liveCache || live
        ? "public, s-maxage=20, stale-while-revalidate=60"
        : "public, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}
