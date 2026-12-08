// The career-by-team split under a player's name in Explore and on Legacy's
// bars (app/lib/team-segments.js), and how its labels are laid out.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { placeLabels, splitByTeam } from "../app/lib/team-segments.js";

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

test("only segments wide enough for their code get a label, centered under it", () => {
  // Roughly Chris Paul's regular seasons at phone width.
  const segs = [
    { team: "NOP", share: 0.36 }, { team: "LAC", share: 0.39 }, { team: "HOU", share: 0.09 },
    { team: "OKC", share: 0.04 }, { team: "PHX", share: 0.11 }, { team: "GSW", share: 0.008 },
    { team: "SAS", share: 0.002 },
  ];
  const W = 370;
  const out = placeLabels(segs, W, 24);
  assert.deepEqual(out.map((l) => l.team), ["NOP", "LAC", "HOU", "PHX"]);
  assert.equal(out[0].x, 0.18 * W);
});

test("no width measured yet, no labels", () => {
  assert.deepEqual(placeLabels([{ team: "LAC", share: 1 }], 0, 24), []);
});
