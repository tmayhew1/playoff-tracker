// Players placed on the team whose roster they are on now. Pure, so the
// routes, the page and the tests run the same code. `rosters` is
// { NBA tricode: [names] } (api/_lib/espn-rosters.js).

import { normalizeName } from "./format.js";

// Joins roster names to projected players: an exact normalized-name match
// first, then for whoever is left, surname + first initial when that pair is
// unique on both sides ("Nic Claxton" / "Nicolas Claxton"), never for a name
// in `rookies` (this year's draft class and college players).
export function joinRosters(players, rosters, rookies = new Set()) {
  const byName = new Map();
  for (const [team, names] of Object.entries(rosters)) {
    for (const n of names) byName.set(normalizeName(n), { team, name: n, used: false });
  }
  const teamOf = new Map();
  for (const p of players) {
    const hit = byName.get(normalizeName(p.name));
    if (hit && !hit.used) { hit.used = true; teamOf.set(p.slug, hit.team); }
  }
  const loose = (n) => {
    const parts = normalizeName(n).split(" ");
    return parts.length > 1 ? `${parts[0][0]} ${parts.slice(1).join(" ")}` : null;
  };
  const count = (list, key) => list.reduce((m, x) => { const k = key(x); if (k) m.set(k, (m.get(k) || 0) + 1); return m; }, new Map());
  const openRoster = [...byName.values()].filter((r) => !r.used && !rookies.has(normalizeName(r.name)));
  const openPlayers = players.filter((p) => !teamOf.has(p.slug));
  const rc = count(openRoster, (r) => loose(r.name)), pc = count(openPlayers, (p) => loose(p.name));
  for (const p of openPlayers) {
    const k = loose(p.name);
    if (!k || rc.get(k) !== 1 || pc.get(k) !== 1) continue;
    const r = openRoster.find((x) => loose(x.name) === k);
    r.used = true;
    teamOf.set(p.slug, r.team);
  }
  const unprojected = {};
  for (const r of byName.values()) if (!r.used) (unprojected[r.team] ||= []).push(r.name);
  return { teamOf, unprojected };
}

// A season's players so far (lib/season-to-date.js playerTotals, each on the
// team he last played for) moved to the team he is on today: a traded player
// to his new team before he has played for it, a waived one to none
// (`team: null`). `playedFor` keeps the team he last played for. A name that
// matches no roster stays put when his own team has an unmatched player with
// his surname, since that is a spelling ("Bub" / "Carlton Carrington"), not
// a move. Without `rosters` everyone stays where they last played.
export function onRosters(players, rosters) {
  if (!players || !rosters) return players;
  const { teamOf, unprojected: unmatched } = joinRosters(players.map((p) => ({ name: p.name, slug: p.name })), rosters);
  const surname = (n) => normalizeName(n).split(" ").slice(1).join(" ");
  return players.map((p) => {
    const kept = surname(p.name) && (unmatched[p.team] || []).some((n) => surname(n) === surname(p.name));
    return { ...p, playedFor: p.team, team: teamOf.get(p.name) || (kept ? p.team : null) };
  });
}
