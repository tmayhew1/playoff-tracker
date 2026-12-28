import { normalizeName } from "../../lib/format";
import { missShrink, updatePlayer } from "../../lib/in-season";
import { ALL_STAR_PICKS } from "../../lib/awards";
import { defVAInfo } from "../../lib/defense-math";
import { playerTotals, teamRecords } from "../../lib/season-to-date";
import { lgaForSeason, valueAdd } from "../../scoring";

// The Look Ahead's players once the season has started (lib/in-season.js): the
// projection placed on today's rosters, with injuries and the team context
// applied, becomes the PRIOR, and the games already played are mixed in.
//
// Each player comes back with the season line (`row`, games played plus games
// left), its VA, and what it was built from: `ytd` and `ytdVa` (the season so
// far, on the projection's own baseline so it adds to the rest), `playedVa`
// (the same games against this season's league, as Season Leaders scores them), `rest` and `restVa` (the games left), `preseason` (the line before any
// game was played — the standings' prior reads it), `maxRest` (the games the
// schedule and a known injury leave), `shrink` (how much of a preseason
// miss is still ahead, for the simulation), and `picks` (the games that count
// toward an All-Star place: those played before the picks are made).
//
// A player on a roster the projection never saw — an international, a
// two-way call-up — who has played MIN_UNPROJECTED minutes joins too, from a
// league-average line at their own minutes: there is nothing else to start
// them from, and the minutes they've played already outweigh it.

export const MIN_UNPROJECTED = 100;
const r1 = (x) => Math.round(x * 10) / 10;
const roundRow = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, k === "g" ? Math.round(v) : r1(v)]));
const ROW = ["g", "mp", "pts", "ast", "stl", "blk", "tov", "drb", "orb", "fgm", "fga", "tpm", "tpa", "ftm", "fta"];
const pickRow = (r) => Object.fromEntries(ROW.map((k) => [k, r[k] || 0]));

// Surname + first initial, for a box-score name the roster spells differently.
const loose = (n) => {
  const parts = normalizeName(n).split(" ");
  return parts.length > 1 ? `${parts[0][0]} ${parts.slice(1).join(" ")}` : null;
};

// Each player's season so far, in order (null without one), and the lines used.
function matchLines(players, toDate) {
  const byName = new Map(), byLoose = new Map();
  for (const r of toDate.players) {
    byName.set(normalizeName(r.name), r);
    const k = `${r.team}|${loose(r.name)}`;
    byLoose.set(k, byLoose.has(k) ? null : r);
  }
  const used = new Set();
  const lines = players.map((p) => {
    let ytd = byName.get(normalizeName(p.name)) || null;
    if (!ytd && p.team) ytd = byLoose.get(`${p.team}|${loose(p.name)}`) || null;
    if (ytd && used.has(ytd)) ytd = null;
    if (ytd) used.add(ytd);
    return ytd;
  });
  return { lines, used };
}

// The games a player's team has played: his own, if he has more (a trade).
const teamGames = (p, ytd, toDate) => Math.max(toDate.records[p.team || ytd?.team]?.g || 0, ytd?.g || 0);

// Player → { team, own }, the games so far, for lib/injuries.js withInjuries.
export function gamesSoFar(players, toDate) {
  const { lines } = matchLines(players, toDate);
  const by = new Map(players.map((p, i) => [p, { team: teamGames(p, lines[i], toDate), own: lines[i]?.g || 0 }]));
  return (p) => by.get(p);
}

// What a player's season holds up to the All-Star picks (lib/awards.js
// ALL_STAR_PICKS): his team's games so far and his own, nothing projected. Once
// the date has passed, only the games through it, with that line as `row`.
function picksWindow(ytd, playedVa, team, played, toDate, lga) {
  const at = ALL_STAR_PICKS[toDate.season];
  if (!at) return null;
  if (toDate.through <= at.through) return { teamGames: played, g: ytd?.g || 0, mp: ytd?.mp || 0, va: playedVa };
  const cut = linesAtPicks(toDate, at.through);
  const y = ytd ? cut.players.get(normalizeName(ytd.name)) : null;
  return { teamGames: Math.max(cut.records[y?.team || team]?.g || at.teamGames, y?.g || 0), g: y?.g || 0, mp: y?.mp || 0, va: y ? r1(valueAdd(pickRow(y), lga)) : 0, row: y ? pickRow(y) : null };
}
const _atPicks = new WeakMap();
function linesAtPicks(toDate, through) {
  if (!_atPicks.has(toDate)) {
    _atPicks.set(toDate, {
      players: new Map(playerTotals(toDate.games, through).map((r) => [normalizeName(r.name), r])),
      records: teamRecords(toDate.games, through),
    });
  }
  return _atPicks.get(toDate);
}

// `defs` is data/def-ratings.json: this season's D Ratings price the defense
// in the games already played (`ytdDva`, the same number Explore's VA+ shows).
export function withSeasonToDate(players, toDate, model, baked, defs = null) {
  const lga = lgaForSeason(baked.base);
  const { lines, used } = matchLines(players, toDate);
  const out = players.map((p, i) => place(p, lines[i], toDate, model, baked, lga, defs));
  // The rest of the league's minutes: players the projection has no line for.
  for (const r of toDate.players) {
    if (used.has(r) || r.mp < MIN_UNPROJECTED) continue;
    const g = r.g, mp = r.mp;
    const prior = { g, mp };
    for (const k of ["ast", "stl", "blk", "tov", "drb", "orb", "tpa", "fta"]) prior[k] = baked.ctx.rate[k] * mp;
    prior.fga = (baked.ctx.rate.fg2a + baked.ctx.rate.tpa) * mp;
    prior.tpm = prior.tpa * baked.ctx.pct.tp;
    prior.fgm = baked.ctx.rate.fg2a * mp * baked.ctx.pct.fg2 + prior.tpm;
    prior.ftm = prior.fta * baked.ctx.pct.ft;
    prior.pts = 2 * (prior.fgm - prior.tpm) + 3 * prior.tpm + prior.ftm;
    const played = toDate.records[r.team]?.g || g;
    const base = {
      slug: r.slug || `x-${normalizeName(r.name).replace(/ /g, "-")}`, name: r.name, team: r.team, pos: r.pos || null,
      exp: null, dpm: null, unprojected: true, last: null,
      row: prior, va: valueAdd(prior, lga), mpg: mp / g,
    };
    out.push(place(base, r, toDate, model, baked, lga, defs, Math.round((g / played) * 82)));
  }
  return out.filter((p) => p.row.g > 0);
}

function place(p, ytd, toDate, model, baked, lga, defs, healthyG = p.injury?.healthyG ?? p.row.g) {
  const team = p.team || ytd?.team || null;
  const played = teamGames(p, ytd, toDate);
  const outGames = p.injury?.toMiss || 0;
  const u = updatePlayer({ prior: p.row, healthyG, ytd, team: { played }, outGames, ctx: baked.ctx }, model);
  const row = roundRow(u.row);
  const y = ytd ? pickRow(ytd) : null;
  const ytdVa = y ? r1(valueAdd(y, lga)) : 0;
  const own = lgaForSeason(toDate.season), playedVa = y ? r1(valueAdd(y, own)) : 0;
  // Null without a rating this season: the projected defense stands in.
  const slug = ytd?.slug || p.slug;
  const d = y && defs && slug ? defVAInfo({ ...y, slug, team: ytd.team }, y.mp, own, defs, toDate.season, "rs")?.dva : null;
  return {
    ...p,
    team,
    preseason: { row: p.row, va: p.va },
    contextVa: p.soloVa != null ? r1(p.va - p.soloVa) : null,
    ytd: y, ytdVa, playedVa, ytdDva: d == null ? null : r1(d),
    rest: roundRow(u.rest), restVa: u.restG > 0 ? r1(valueAdd(u.rest, lga)) : 0,
    maxRest: Math.max(0, 82 - played - outGames),
    picks: picksWindow(ytd, playedVa, team, played, toDate, own),
    shrink: Math.round(missShrink(ytd?.mp, model) * 1000) / 1000,
    row, va: r1(valueAdd(u.row, lga)),
    mpg: row.g > 0 ? r1(row.mp / row.g) : r1(u.mpg),
  };
}
