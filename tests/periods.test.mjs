// The box score's quarter view: scripts/R/fetch_period_boxes.R bakes each
// playoff game split by quarter into app/data/periods-<season>.json, and
// /api/boxscore (periodLines) turns a game's compact lines back into box lines.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { periodLines } from "../app/api/boxscore/route.js";
import { periodName } from "../app/lib/periods.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "app", "data", f), "utf8"));
const SEASON = "2024-25";

test("every baked game's quarters add up to its final score", () => {
  const per = read(`periods-${SEASON}.json`);
  const hist = read(`history-${SEASON}.json`);
  let n = 0;
  for (const s of hist.series) {
    for (const g of s.games) {
      const p = periodLines(per, g.gameId, g.home.tri, []);
      assert.ok(p, `${g.gameId} has quarters`);
      assert.deepEqual(Object.keys(p).slice(0, 4), ["q1", "q2", "q3", "q4"]);
      const pts = (side) => Object.values(p).reduce((t, q) => t + q[side].reduce((a, l) => a + l.pts, 0), 0);
      assert.equal(pts("home"), g.home.score, `${g.gameId} home`);
      assert.equal(pts("away"), g.away.score, `${g.gameId} away`);
      n++;
    }
  }
  assert.ok(n > 80);
});

test("lines take the full box's name by slug, and fall back to the id", () => {
  const per = { cols: ["id", "team", "mp", "pts"], games: { X: { q1: [["abc01", "DEN", 6, 4], ["Someone Old", "LAC", 2, 0]] } } };
  const p = periodLines(per, "X", "DEN", [{ slug: "abc01", name: "A. Player" }]);
  assert.equal(p.q1.home[0].name, "A. Player");
  assert.equal(p.q1.home[0].slug, "abc01");
  assert.equal(p.q1.away[0].name, "Someone Old");
  assert.equal(p.q1.away[0].slug, null);
  assert.equal(periodLines(per, "Y", "DEN", []), null);
});

test("period labels read in plain words", () => {
  assert.deepEqual(["game", "q1", "q4", "ot1", "ot2"].map(periodName),
    ["Full game", "1st quarter", "4th quarter", "Overtime", "2nd overtime"]);
});
