// Players on the team they are on today (app/lib/rosters.js): a trade or a
// waiver moves a player before his next game does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { onRosters } from "../app/lib/rosters.js";
import { lineupFactor } from "../app/lib/team-context.js";

const LGA = { la2P: 0.54, la3P: 0.36, laFT: 0.78 };
const man = (name, team, fga = 10) => ({
  name, team, g: 30, mp: 900, fga: 30 * fga, fgm: 15 * fga, tpa: 9 * fga, tpm: 3 * fga, fta: 90, ftm: 70, orb: 30, tov: 45,
});
const SEASON = [man("Anthony Davis", "WAS", 20), man("Trae Young", "WAS"), man("Reece Beekman", "WAS"), man("Carlton Carrington", "WAS"),
  man("Nicolas Claxton", "BKN"), man("Stephen Curry", "GSW"), man("Moses Moody", "GSW")];
const ROSTERS = {
  WAS: ["Trae Young", "Bub Carrington", "Moses Moody"], GSW: ["Stephen Curry", "Anthony Davis"], BKN: ["Nic Claxton"],
};
const teams = (players) => Object.fromEntries(players.map((p) => [p.name, p.team]));

test("onRosters: a traded player is on his new team before he has played for it, a waived one on none", () => {
  const t = teams(onRosters(SEASON, ROSTERS));
  assert.equal(t["Anthony Davis"], "GSW");
  assert.equal(t["Moses Moody"], "WAS");
  assert.equal(t["Reece Beekman"], null);
  assert.equal(t["Trae Young"], "WAS");
});

test("onRosters: a name spelled another way is not a move", () => {
  const t = teams(onRosters(SEASON, ROSTERS));
  assert.equal(t["Nicolas Claxton"], "BKN");
  assert.equal(t["Carlton Carrington"], "WAS");
});

test("onRosters: without rosters everyone stays where they last played", () => {
  assert.deepEqual(onRosters(SEASON, null), SEASON);
});

test("lineupFactor with a roster: the one who left plays no minutes, the one who came does", () => {
  const now = onRosters(SEASON, ROSTERS);
  const r = lineupFactor(now.filter((p) => p.playedFor === "WAS"), new Set(), LGA, 30, now.filter((p) => p.team === "WAS"));
  assert.deepEqual(Object.keys(r.minutes).sort(), ["Carlton Carrington", "Moses Moody", "Trae Young"]);
  // Losing the 20-shot star counts against the season he was part of.
  assert.ok(r.factor < 1);
});
