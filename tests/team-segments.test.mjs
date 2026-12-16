// The career-by-team split under a player's name in Explore and on Legacy's
// bars (app/lib/team-segments.js), and how its labels are laid out.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { FAINT, STRONG_VA_PER_G, barStrength, placeAllLabels, pickStint, placeTwoSided, splitByStint, splitByTeam } from "../app/lib/team-segments.js";

// Blake Griffin's regular seasons, VA per season (as on the By Player table).
const BLAKE = [
  ["2010-11", "LAC", 860.8], ["2011-12", "LAC", 690.7], ["2012-13", "LAC", 716.6],
  ["2013-14", "LAC", 1093.2], ["2014-15", "LAC", 821.8], ["2015-16", "LAC", 404.5],
  ["2016-17", "LAC", 681.7], ["2017-18", "2TM", 533.0], ["2018-19", "DET", 849.0],
  ["2019-20", "DET", -3.9], ["2020-21", "2TM", 4.6], ["2021-22", "BKN", -14.8],
  ["2022-23", "BOS", -20.1],
].map(([season, team, va]) => ({ season, team, va }));

test("splits a career by team, earliest first, with below-zero stints set aside", () => {
  const { segments, below } = splitByTeam(BLAKE, BLAKE, (s) => s.va);
  assert.deepEqual(segments.map((t) => t.team), ["LAC", "2TM", "DET"]);
  assert.deepEqual(below.map((t) => t.team), ["BKN", "BOS"]);
  assert.ok(Math.abs(segments.reduce((s, t) => s + t.share, 0) - 1) < 1e-12);
  // Both 2TM seasons count toward one grey segment.
  assert.equal(segments[1].seasons, 2);
  assert.equal(segments[2].value, 849.0 - 3.9);
});

test("a career at or below zero has no segments", () => {
  const rows = [{ season: "2001-02", team: "LAL", va: -5 }];
  const { segments, below } = splitByTeam(rows, rows, (s) => s.va);
  assert.deepEqual(segments, []);
  assert.deepEqual(below.map((t) => t.team), ["LAL"]);
});

test("every team gets a code: slivers are spread apart, in order, inside the bar", () => {
  const segs = [
    { team: "NOP", share: 0.36 }, { team: "LAC", share: 0.39 }, { team: "HOU", share: 0.09 },
    { team: "OKC", share: 0.04 }, { team: "PHX", share: 0.11 }, { team: "GSW", share: 0.008 },
    { team: "SAS", share: 0.002 },
  ];
  const W = 370, LW = 24;
  const out = placeAllLabels(segs, W, LW);
  assert.deepEqual(out.map((l) => l.team), segs.map((t) => t.team));
  // A wide segment's code stays right under it.
  assert.equal(out[0].x, 0.18 * W);
  assert.equal(out[0].anchor, 0.18 * W);
  for (let i = 1; i < out.length; i++) assert.ok(out[i].x - out[i - 1].x >= LW - 1e-9, "no overlap");
  assert.ok(out[0].x >= LW / 2 && out[out.length - 1].x <= W - LW / 2 + 1e-9, "inside the bar");
  // The last sliver's code moved left to make room; its anchor didn't.
  assert.ok(out[6].x < out[6].anchor);
});

test("more codes than fit are spaced evenly across the width", () => {
  const segs = Array.from({ length: 20 }, (_, i) => ({ team: `T${i}`, share: 1 / 20 }));
  const out = placeAllLabels(segs, 300, 24);
  assert.equal(out.length, 20);
  assert.ok(Math.abs(out[1].x - out[0].x - 15) < 1e-9);
  assert.deepEqual(placeAllLabels(segs, 0, 24), []);
});

test("color strength: faint at or below zero, full at the cap, straight line between", () => {
  assert.equal(barStrength(-2), FAINT);
  assert.equal(barStrength(0), FAINT);
  assert.equal(barStrength(STRONG_VA_PER_G), 1);
  assert.equal(barStrength(STRONG_VA_PER_G * 3), 1);
  assert.ok(Math.abs(barStrength(STRONG_VA_PER_G / 2) - (FAINT + 1) / 2) < 1e-12);
  assert.equal(barStrength(NaN), FAINT);
});

test("codes stay below when they all fit, and alternate above and below when crowded", () => {
  const roomy = [{ team: "HOU", share: 0.3 }, { team: "LAL", share: 0.4 }, { team: "SAS", share: 0.3 }];
  const r = placeTwoSided(roomy, 370, 24);
  assert.deepEqual(r.below.map((l) => l.team), ["HOU", "LAL", "SAS"]);
  assert.deepEqual(r.above, []);
  const crowded = [
    { team: "NOP", share: 0.36 }, { team: "LAC", share: 0.39 }, { team: "HOU", share: 0.09 },
    { team: "OKC", share: 0.04 }, { team: "PHX", share: 0.11 }, { team: "GSW", share: 0.008 },
    { team: "SAS", share: 0.002 },
  ];
  const c = placeTwoSided(crowded, 370, 24);
  assert.deepEqual(c.below.map((l) => l.team), ["NOP", "HOU", "PHX", "SAS"]);
  assert.deepEqual(c.above.map((l) => l.team), ["LAC", "OKC", "GSW"]);
  for (const row of [c.below, c.above]) {
    for (let i = 1; i < row.length; i++) assert.ok(row[i].x - row[i - 1].x >= 24 - 1e-9);
  }
});

test("a return to an old team is its own stint, in the order it was played", () => {
  // Steve Nash's regular seasons: games and VA.
  const NASH = [
    ["1996-97", "PHX", 65, -5.6], ["1997-98", "PHX", 76, 216.8], ["1998-99", "DAL", 40, -74.1],
    ["1999-00", "DAL", 56, 33.4], ["2000-01", "DAL", 70, 563.5], ["2001-02", "DAL", 82, 847.8],
    ["2002-03", "DAL", 82, 903.9], ["2003-04", "DAL", 78, 724.2], ["2004-05", "PHX", 75, 924.5],
    ["2005-06", "PHX", 79, 1163.8], ["2006-07", "PHX", 76, 1177.5], ["2007-08", "PHX", 81, 1011.6],
    ["2008-09", "PHX", 74, 721.6], ["2009-10", "PHX", 81, 968.3], ["2010-11", "PHX", 75, 760.6],
    ["2011-12", "PHX", 62, 551.2], ["2012-13", "LAL", 50, 188.4], ["2013-14", "LAL", 15, 14.6],
  ].map(([season, team, gp, va]) => ({ season, team, gp, va }));
  // Given out of order, as a sorted table would hand them over.
  const segs = splitByStint([...NASH].reverse(), (s) => s.gp, (s) => s.va);
  assert.deepEqual(segs.map((t) => t.team), ["PHX", "DAL", "PHX", "LAL"]);
  assert.equal(new Set(segs.map((t) => t.key)).size, 4);
  assert.equal(segs[0].value, 141);
  assert.equal(segs[0].seasons, 2);
  assert.ok(Math.abs(segs[0].vaPerG - (216.8 - 5.6) / 141) < 1e-12);
  assert.ok(Math.abs(segs.reduce((a, t) => a + t.share, 0) - 1) < 1e-12);
  assert.deepEqual(splitByStint([], (s) => s.gp, (s) => s.va), []);
  assert.deepEqual(segs[0].list, ["1996-97", "1997-98"]);

  // Tapping the bar: PHX selects both Suns runs; tapping the second drops it,
  // leaving only the first; tapping it again brings it back; tapping the last
  // run left clears; another team switches over with all its runs on.
  const [phx1, dal, phx2] = segs.map((t) => t.key);
  const none = { team: null, off: [] };
  const both = pickStint(none, segs, "PHX", phx1);
  assert.deepEqual(both, { team: "PHX", off: [] });
  const first = pickStint(both, segs, "PHX", phx2);
  assert.deepEqual(first, { team: "PHX", off: [phx2] });
  assert.deepEqual(pickStint(first, segs, "PHX", phx2), both);
  assert.deepEqual(pickStint(first, segs, "PHX", phx1), none);
  assert.deepEqual(pickStint(first, segs, "DAL", dal), { team: "DAL", off: [] });
  assert.deepEqual(pickStint({ team: "DAL", off: [] }, segs, "DAL", dal), none);
});
