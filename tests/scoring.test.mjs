// Unit tests for the Value Added math (app/scoring.js) against the baked data.
//
//   npm test
//
// Two kinds of check. Invariants hold for every player-season and should never
// need editing. Pinned values lock specific numbers so a formula change can't
// slip through unnoticed — when a change is intended, update the pin in the
// same commit and say why.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  valueAdd, valueAddParts, valueAddByCategory, VA_CATEGORY_KEYS,
  lgaForSeason, baselineCoverage,
} from "../app/scoring.js";
import { defVAInfo, leagueDRtgLine, stintTeam, teamCoverageW } from "../app/lib/defense-math.js";

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "data");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
const seasonsOf = (re) => fs.readdirSync(DATA).map((f) => f.match(re)?.[1]).filter(Boolean).sort();
const LB_SEASONS = seasonsOf(/^leaderboard-(\d{4}-\d{2})\.json$/);
const RS_SEASONS = seasonsOf(/^regular-season-(\d{4}-\d{2})\.json$/);
const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

test("every baked season has a baseline for all ten categories", () => {
  assert.ok(RS_SEASONS.length >= 40, `only ${RS_SEASONS.length} regular-season files`);
  for (const s of RS_SEASONS) {
    const c = baselineCoverage(lgaForSeason(s));
    assert.ok(c.complete, `${s} is missing ${c.missing.join(", ")}`);
  }
});

test("the ten categories sum to the season's VA", () => {
  for (const s of RS_SEASONS) {
    const lga = lgaForSeason(s);
    for (const p of read(`regular-season-${s}.json`).players) {
      const cats = valueAddByCategory(p, lga);
      assert.deepEqual(Object.keys(cats).sort(), [...VA_CATEGORY_KEYS].sort());
      const sum = Object.values(cats).reduce((a, b) => a + b, 0);
      assert.ok(close(sum, valueAdd(p, lga)), `${s} ${p.name}: ${sum} vs ${valueAdd(p, lga)}`);
    }
  }
});

// The same check as `npm run rebake:va -- --check`: the playoff VA written into
// each leaderboard by the R bake must be what scoring.js computes today. A
// failure means the JS math and the baked data have drifted apart.
test("baked playoff VA matches scoring.js", () => {
  for (const s of LB_SEASONS) {
    const lga = lgaForSeason(s, false, "po");
    for (const p of read(`leaderboard-${s}.json`).players) {
      if (p.va == null) continue;
      const va = valueAddParts(p, lga).va;
      assert.ok(close(p.va, va, 1e-6), `${s} ${p.name}: baked ${p.va}, computed ${va}`);
    }
  }
});

test("pinned: LeBron James 2015-16 playoffs", () => {
  const p = read("leaderboard-2015-16.json").players.find((r) => r.slug === "jamesle01");
  const lga = lgaForSeason("2015-16", false, "po");
  assert.ok(close(valueAdd(p, lga), 439.75, 0.01), String(valueAdd(p, lga)));
  const cats = valueAddByCategory(p, lga);
  assert.ok(close(cats.Points, 230.86, 0.01), String(cats.Points));
  assert.ok(close(cats.Assists, 127.59, 0.01), String(cats.Assists));
});

test("pinned: Stephen Curry 2015-16 regular season", () => {
  const p = read("regular-season-2015-16.json").players.find((r) => r.slug === "curryst01");
  const va = valueAdd(p, lgaForSeason("2015-16"));
  assert.ok(close(va, 2068.17, 0.01), String(va));
});

test("a player who never plays adds nothing", () => {
  const va = valueAdd({ mp: 0, pts: 0, ast: 0, stl: 0, blk: 0, tov: 0, drb: 0, orb: 0,
    fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0 }, lgaForSeason("2015-16"));
  assert.ok(close(va, 0), String(va));
});

test("defVAInfo stays out of the way without ratings", () => {
  const p = read("regular-season-2015-16.json").players[0];
  assert.equal(defVAInfo(p, p.mp, lgaForSeason("2015-16"), null, "2015-16"), null);
  assert.equal(defVAInfo(p, p.mp, lgaForSeason("2015-16"), {}, "2015-16"), null);
});

test("a season in progress regresses its D Rating by the games played so far", () => {
  const lga = lgaForSeason("2015-16");
  const p = read("regular-season-2015-16.json").players.find((r) => r.g >= 70);
  const season = { rs: { [p.slug]: 95 } };
  const done = { "2015-16": season };
  const live = { "2015-16": { ...season, inProgress: true } };
  const net = (defs, g) => defVAInfo({ ...p, g }, p.mp, lga, defs, "2015-16").dva;
  // Two games in, about an eighth of the edge counts; the full schedule, all of it.
  const early = net(live, 2) / net(done, 2);
  assert.ok(early > 0.1 && early < 0.15, String(early));
  assert.ok(close(net(live, 82), net(done, 82)));
  // A finished season is untouched whatever the games, and the weight grows with them.
  assert.ok(close(net(done, 2), net(done, 60)));
  assert.ok(net(live, 2) < net(live, 20) && net(live, 20) < net(live, 60));
});

test("the D Rating league line is the average team, so an average team's edge is zero", () => {
  const lga = lgaForSeason("2015-16");
  const team = { AAA: { drtg: 104, stlpm: 0.03, blkpm: 0.02, g: 82 }, BBB: { drtg: 106, stlpm: 0.03, blkpm: 0.02, g: 82 } };
  for (let i = 0; i < 8; i++) team[`T${i}`] = { drtg: 105, stlpm: 0.03, blkpm: 0.02, g: 82 };
  // Line from the team map, not the per-possession figure (a different possession count).
  assert.ok(close(leagueDRtgLine(team, lga), 105));
  assert.ok(close(leagueDRtgLine({ AAA: team.AAA }, lga), lga.laPTSperPoss * 100));
  // A player rated exactly at his average team's line nets nothing.
  const p = { slug: "x", team: "T0", g: 82, mp: 2000, stl: 60, blk: 40 };
  const defs = { "2015-16": { rs: { x: 105 }, team } };
  const info = defVAInfo(p, p.mp, lga, defs, "2015-16");
  assert.ok(close(info.laDRtg, 105) && close(info.dva, 0), JSON.stringify(info));
});

test("a combined (RS+PO) D Rating is its two halves scored on their own boards and added", () => {
  const season = "2020-21", defs = read("def-ratings.json");
  const rs = read(`regular-season-${season}.json`).players.find((r) => r.slug === "tuckepj01");
  const po = read(`leaderboard-${season}.json`).players.find((r) => r.slug === "tuckepj01");
  // Traded before the playoffs: a 2TM regular season, then Milwaukee's run.
  assert.equal(rs.team, "2TM");
  assert.equal(po.team, "MIL");
  const row = {
    slug: rs.slug, team: po.team, rsTeam: rs.team, rsStints: rs.stints, gp: rs.g + po.gp, mp: rs.mp + po.mp,
    stl: rs.stl + po.stl, blk: rs.blk + po.blk, mpPo: po.mp, gpPo: po.gp, stlPo: po.stl, blkPo: po.blk,
  };
  const a = defVAInfo({ ...rs, gp: rs.g }, rs.mp, lgaForSeason(season), defs, season, "rs").dva;
  const b = defVAInfo(po, po.mp, lgaForSeason(season, false, "po"), defs, season, "po").dva;
  const c = defVAInfo(row, row.mp, lgaForSeason(season), defs, season, "rs");
  assert.ok(close(c.dva, a + b), JSON.stringify({ a, b, c }));
  // The regular-season half is read against Houston and Milwaukee by his
  // games with each (32 and 20), not against Milwaukee alone.
  assert.deepEqual(rs.stints, { HOU: 32, MIL: 20 });
  assert.ok(c.teamDrtg != null);
  // Pinned: -0.73 per game. Was -2.31 when the summed row was read as one
  // regular season against Milwaukee's line, then -1.15 with the halves split
  // but the 2TM half still charged all of the team gap (vs-league fallback).
  assert.ok(close(c.dva / row.gp, -0.725, 0.005), String(c.dva / row.gp));
});

test("a traded player is read against the games-weighted line of the teams he played for", () => {
  const lga = lgaForSeason("2015-16");
  const team = { BAD: { drtg: 110, stlpm: 0.03, blkpm: 0.02, g: 82 }, GOOD: { drtg: 102, stlpm: 0.03, blkpm: 0.02, g: 82 } };
  for (let i = 0; i < 8; i++) team[`T${i}`] = { drtg: 105, stlpm: 0.03, blkpm: 0.02, g: 82 };
  // One stint is exactly the one-team row, coverage weight included.
  const one = stintTeam(team, { BAD: 40 });
  assert.ok(close(one.drtg, 110) && close(one.covW, teamCoverageW(40, 82)));
  const defs = { "2015-16": { rs: { x: 109 }, team } };
  const base = { slug: "x", g: 40, mp: 1200, stl: 36, blk: 24 };
  const asTeam = defVAInfo({ ...base, team: "BAD" }, base.mp, lga, defs, "2015-16");
  const asStint = defVAInfo({ ...base, team: "2TM", stints: { BAD: 40 } }, base.mp, lga, defs, "2015-16");
  assert.ok(close(asTeam.dva, asStint.dva), JSON.stringify({ asTeam, asStint }));
  // Two stints: the line is the games-weighted mix, and the row now carries a
  // team share instead of the whole gap (w = 1) the vs-league fallback charged.
  const row = { slug: "x", team: "2TM", stints: { BAD: 30, GOOD: 10 }, g: 40, mp: 1200, stl: 36, blk: 24 };
  const i = defVAInfo(row, row.mp, lga, defs, "2015-16");
  assert.ok(close(i.teamSeasonDrtg, 0.75 * 110 + 0.25 * 102), JSON.stringify(i));
  assert.ok(i.w != null && i.w < 1);
  // Without stints, or with a stint the team map can't place, the fallback stands.
  const bare = defVAInfo({ ...row, stints: undefined }, row.mp, lga, defs, "2015-16");
  const lost = defVAInfo({ ...row, stints: { BAD: 30, XXX: 10 } }, row.mp, lga, defs, "2015-16");
  assert.equal(bare.teamDrtg, null);
  assert.ok(close(lost.dva, bare.dva));
});

test("in progress, the team's edge over the league is charged once, not again inside IND", () => {
  const lga = lgaForSeason("2015-16");
  const team = { BAD: { drtg: 110, stlpm: 0.03, blkpm: 0.02, g: 16 } };
  for (let i = 0; i < 9; i++) team[`T${i}`] = { drtg: 105, stlpm: 0.03, blkpm: 0.02, g: 16 };
  // On a bad defence, a player exactly as good as his team: IND is zero, so
  // all of his dVA is his share of the team's deficit — not more.
  const p = { slug: "x", team: "BAD", g: 16, mp: 500, stl: 15, blk: 10 };
  const defs = { "2015-16": { rs: { x: 110 }, rsOn: { x: 110 }, teamOn: { BAD: 110 }, team, inProgress: true } };
  const i = defVAInfo(p, p.mp, lga, defs, "2015-16");
  assert.ok(close(i.teamDrtg - i.drtg, 0), JSON.stringify(i));
  assert.ok(close(i.dva, (i.w * (i.laDRtg - i.teamDrtg) / 100) * lga.laPOSSperM * p.mp));
});
