// Known injuries on the Look Ahead: a player reported out to start the season
// is projected for only the games left after the estimated return.
//
// Pure — no fs, no fetch — so /api/projections and the tests run the same code.
// Two sources, merged by name (mergeInjuries):
//
//   data/injuries.json   a curated list from injury reporting, each entry dated
//   the ESPN feed        read live at request time (parseEspnInjuries)
//
// The newer report on a player wins. Day-to-day listings are ignored: they
// cost a game or two, which the projected availability already prices in.
//
// The projection's games are its availability (games / schedule) applied to
// the schedule left after the return, so a player projected for 70 of 82 who
// is out the first 41 comes back to 35: the per-game line stays, and the
// minutes given up go to teammates in the team context that runs next.

import { normalizeName } from "./format.js";
import { scaleRow } from "./projection-model.js";

const DAY = 86400000;
const toTime = (s) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
};

// Regular-season games played before `date`, at an even pace from start to end.
export function gamesMissed(date, { seasonStart, seasonEnd, schedule = 82 }) {
  const t = toTime(date), a = toTime(seasonStart), b = toTime(seasonEnd);
  if (t == null || a == null || b == null || b <= a) return 0;
  const f = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return Math.round(schedule * f);
}

// A player's row with `missed` games taken off the front of the schedule.
export function applyInjury(row, missed, schedule = 82) {
  if (!(missed > 0) || !(row?.g > 0)) return row;
  const g = Math.round(row.g * Math.max(0, schedule - missed) / schedule);
  const out = scaleRow(row, g);
  for (const k of Object.keys(out)) if (k !== "g") out[k] = Math.round(out[k] * 10) / 10;
  return out;
}

const OUT_FOR_SEASON = /\b(out for the (rest of the )?season|miss the (entire |rest of the )?(\d{4}-\d{2} )?season|season-ending)\b/i;

// ESPN's site API injuries feed → [{ name, status, injury, return, out, asOf, note, source }].
// Read defensively: a field ESPN drops just leaves that entry less specific.
export function parseEspnInjuries(json, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const out = [];
  for (const team of json?.injuries || []) {
    for (const it of team?.injuries || []) {
      const name = it?.athlete?.displayName || it?.athlete?.fullName;
      const status = String(it?.status || it?.type?.description || "");
      if (!name || !/^out$/i.test(status.trim())) continue; // Day-To-Day, Questionable, … aren't absences to plan around
      const d = it.details || {};
      const comment = `${it.longComment || ""} ${it.shortComment || ""}`;
      const ofs = /^OFS$/i.test(d.fantasyStatus?.abbreviation || d.fantasyStatus?.description || "") || OUT_FOR_SEASON.test(comment);
      const parts = [d.type, d.detail && d.detail !== d.type ? d.detail : null, d.side && d.side !== "Not Specified" ? d.side.toLowerCase() : null].filter(Boolean);
      out.push({
        name, status: "Out",
        injury: parts.length ? `${parts[0]}${parts.length > 1 ? ` (${parts.slice(1).join(", ")})` : ""}` : "Undisclosed",
        out: ofs ? "season" : undefined,
        return: !ofs && toTime(d.returnDate) != null ? String(d.returnDate).slice(0, 10) : undefined,
        asOf: toTime(it.date) != null ? String(it.date).slice(0, 10) : today,
        note: (it.shortComment || "").trim() || undefined,
        source: "espn",
      });
    }
  }
  return out;
}

// The same feed as the night's injury report, for the Live tab's pregame card
// (/api/injuries): everyone listed, with his team and whether he is ruled out
// — [{ name, team, out, status, injury, note, date }]. `out` is ESPN's "Out"
// (or its fantasy OUT / OFS flag); anything else — Day-To-Day, Questionable,
// Doubtful — is listed but expected to play. `team` is ESPN's abbreviation
// (the caller maps it to the NBA's), null when the feed doesn't carry one.
export function parseEspnInjuryReport(json) {
  const out = [];
  for (const team of json?.injuries || []) {
    for (const it of team?.injuries || []) {
      const name = it?.athlete?.displayName || it?.athlete?.fullName;
      if (!name) continue;
      const status = String(it?.status || it?.type?.description || "").trim();
      const d = it.details || {};
      const flag = String(d.fantasyStatus?.abbreviation || d.fantasyStatus?.description || "");
      const parts = [d.type, d.detail && d.detail !== d.type ? d.detail : null, d.side && d.side !== "Not Specified" ? d.side.toLowerCase() : null].filter(Boolean);
      out.push({
        name,
        team: it.athlete?.team?.abbreviation || team?.abbreviation || team?.team?.abbreviation || null,
        teamName: team?.displayName || it.athlete?.team?.displayName || null,
        out: /^out\b/i.test(status) || /^(OUT|OFS)$/i.test(flag),
        status: status || "Listed",
        injury: parts.length ? `${parts[0]}${parts.length > 1 ? ` (${parts.slice(1).join(", ")})` : ""}` : null,
        note: (it.shortComment || "").trim() || null,
        date: toTime(it.date) != null ? String(it.date).slice(0, 10) : null,
      });
    }
  }
  return out;
}

// Who is out of a team's game on `report` (/api/injuries `players`), for its
// season's `players`: { out, listed, unplayed }. `out` and `listed` map a
// player's name (normalized) to his entry — ruled out, or on the report but
// expected to play; `unplayed` are the team's ruled-out players with no game
// this season to show a line for. An entry is the team's by its tricode or,
// where the feed carries none, by the name being one of its players'; one
// dated before a game the player has since played in is stale and dropped.
export function availability(players, report, tri) {
  const res = { out: new Map(), listed: new Map(), unplayed: [] };
  const byName = new Map((players || []).map((p) => [normalizeName(p.name), p]));
  for (const e of report || []) {
    const k = normalizeName(e.name), p = byName.get(k);
    if (e.team ? e.team !== tri : !p) continue;
    if (p && e.date && p.last > e.date) continue;
    if (!e.out) res.listed.set(k, e);
    else if (p) res.out.set(k, e);
    else res.unplayed.push(e);
  }
  return res;
}

// One entry per player: the most recent report, the curated list winning a tie
// (it was written from the fuller reporting). A live "Out" with no date and no
// curated entry is taken as two weeks from now.
export function mergeInjuries(curated, live, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const by = new Map();
  for (const e of curated?.players || []) by.set(normalizeName(e.name), { ...e, source: e.source || "reported" });
  for (const e of live || []) {
    const k = normalizeName(e.name), cur = by.get(k);
    if (cur && (toTime(cur.asOf) ?? 0) >= (toTime(e.asOf) ?? 0)) continue;
    // A live listing that adds no timetable doesn't undo a dated one.
    if (cur && !e.out && !e.return) continue;
    by.set(k, e.out || e.return ? e : { ...e, return: new Date(toTime(today) + 14 * DAY).toISOString().slice(0, 10) });
  }
  return by;
}

// What an injury costs, once `team` games are in and the player has appeared
// in `own` of them: { missed, toMiss }. `toMiss` is the games still ahead of
// the return date. `missed` is the whole season's: the games before the return
// less the ones he played, since a player hurt in December was there in
// November. Before opening night the two are the same.
export function injuryGames(entry, season, { team = 0, own = 0 } = {}) {
  const schedule = season.schedule || 82;
  const before = entry.out === "season" ? schedule : gamesMissed(entry.return, season);
  const played = Math.max(team, own);
  const toMiss = Math.max(0, before - played);
  return { missed: Math.min(before, played - own + toMiss), toMiss };
}

// Places the merged injuries on the projected players: each matched row is cut
// by the games missed (VA re-priced by `vaOf`), and the player carries `injury`
// for the page to show. `playedOf` gives a player's games so far as
// { team, own } (none before the season starts). A player out for the season
// without a game comes back with none; the route takes them off the board
// rather than leave a zero-game row.
export function withInjuries(players, injuries, season, vaOf = null, playedOf = null) {
  const schedule = season.schedule || 82;
  return players.map((p) => {
    const e = injuries.get(normalizeName(p.name));
    if (!e) return p;
    const soFar = playedOf?.(p) || { team: 0, own: 0 };
    const { missed, toMiss } = injuryGames(e, season, soFar);
    if (!(missed > 0)) return p;
    const row = applyInjury(p.row, missed, schedule);
    return {
      ...p, row,
      va: vaOf && row.g > 0 ? Math.round(vaOf(row) * 10) / 10 : row.g > 0 ? p.va : 0,
      mpg: row.g > 0 ? Math.round((row.mp / row.g) * 10) / 10 : p.mpg,
      injury: {
        injury: e.injury, note: e.note || null, out: e.out || null, return: e.out ? null : e.return,
        missed, toMiss, missedSoFar: Math.max(0, soFar.team - soFar.own), started: soFar.team > 0,
        healthyG: p.row.g, healthyVa: p.va, asOf: e.asOf || null, source: e.source,
      },
    };
  });
}
