// Tonight's games on the regular-season board (app/lib/live-lines.js): a game
// in progress counts toward G as the share of it played, and its lines add
// onto the baked totals.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { addLiveLines, addLiveLinesToIndex, clockSeconds, gameFraction, liveLines, sameFeed } from "../app/lib/live-lines.js";
import { zoneGames, zoneMinutes, zoneVAVec } from "../app/scoring.js";

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≉ ${b}`);

test("the clock reads as seconds left", () => {
  assert.equal(clockSeconds("PT05M21.00S"), 321);
  assert.equal(clockSeconds("PT00M45.20S"), 45.2);
  assert.equal(clockSeconds(""), null);
});

test("a game counts as the share of it played", () => {
  close(gameFraction({ gameStatus: 2, period: 1, gameClock: "PT12M00.00S" }), 0);
  close(gameFraction({ gameStatus: 2, period: 2, gameClock: "PT00M00.00S" }), 0.5);
  close(gameFraction({ gameStatus: 2, period: 3, gameClock: "PT06M00.00S" }), 0.625);
  close(gameFraction({ gameStatus: 2, period: 4, gameClock: "PT00M00.00S" }), 1);
  // Overtime: of the game as it now stands, regulation plus one OT.
  close(gameFraction({ gameStatus: 2, period: 5, gameClock: "PT02M30.00S" }), (2880 + 150) / 3180);
  assert.equal(gameFraction({ gameStatus: 3, period: 4 }), 1);
  assert.equal(gameFraction({ gameStatus: 1, period: 0 }), 0);
});

const player = (name, extra = {}) => ({ name, mp: 10, pts: 8, ast: 2, stl: 0, blk: 1, tov: 1, drb: 3, orb: 1, fgm: 3, fga: 6, tpm: 1, tpa: 3, ftm: 1, fta: 2, ...extra });
const GAMES = [
  { gameId: "1", date: "2026-10-23", gameStatus: 2, period: 3, gameClock: "PT06M00.00S",
    box: { home: { tri: "DAL", players: [player("Cooper Flagg"), player("Bench Guy", { mp: 0 })] }, away: { tri: "SAS", players: [player("Victor Wembanyama", { pts: 20 })] } } },
  { gameId: "2", gameStatus: 3, period: 4, gameClock: "",
    box: { home: { tri: "NYK", players: [player("Jalen Brunson")] }, away: { tri: "BOS", players: [] } } },
  { gameId: "3", gameStatus: 2, period: 1, gameClock: "PT08M00.00S", box: null },
];

test("lines come from boxed games, players who've played only", () => {
  const lines = liveLines(GAMES);
  assert.deepEqual(lines.map((l) => l.name), ["Cooper Flagg", "Victor Wembanyama", "Jalen Brunson"]);
  close(lines[0].frac, 0.625);
  assert.equal(lines[0].live, true);
  assert.equal(lines[2].frac, 1);
  assert.equal(lines[2].live, false);
});

test("lines add onto the baked totals; a debut joins as a new row", () => {
  const baked = [
    { name: "Victor Wembanyama", team: "SAS", slug: "wembavi01", g: 2, mp: 60, pts: 50, ast: 4, stl: 2, blk: 8, tov: 5, drb: 20, orb: 4, fgm: 18, fga: 35, tpm: 4, tpa: 12, ftm: 10, fta: 12 },
    { name: "Jalen Brunson", team: "NYK", slug: "brunsja01", g: 2, mp: 70, pts: 60, ast: 14, stl: 1, blk: 0, tov: 4, drb: 5, orb: 1, fgm: 22, fga: 44, tpm: 6, tpa: 16, ftm: 10, fta: 11 },
  ];
  const rows = addLiveLines(baked, liveLines(GAMES));
  const wemby = rows.find((r) => r.name === "Victor Wembanyama");
  assert.equal(wemby.g, 2.625);
  assert.equal(wemby.pts, 70);
  assert.deepEqual(wemby.live, { gameId: "1", date: "2026-10-23", frac: 0.625 });
  const brunson = rows.find((r) => r.name === "Jalen Brunson");
  assert.equal(brunson.g, 3);
  assert.equal(brunson.live, undefined);
  const flagg = rows.find((r) => r.name === "Cooper Flagg");
  assert.equal(flagg.team, "DAL");
  assert.equal(flagg.g, 0.625);
  // The baked rows themselves are left as they were.
  assert.equal(baked[0].g, 2);
  assert.equal(addLiveLines(baked, []), baked);
  // The zones' coverage is held from before the first line, not moved by it.
  assert.equal(wemby.zoneGp, 2);
  assert.equal(wemby.zoneMp, 60);
  assert.equal(flagg.zoneGp, 0);
});

test("a moved row's zones read per game over the games they cover", () => {
  const lga = { zoneFG: { z03: 0.65, z310: 0.45, z1016: 0.42, z16xp: 0.4 } };
  const baked = [{ name: "Tyrese Maxey", team: "PHI", g: 10, mp: 370, pts: 268, fgm: 90, fga: 190, tpm: 22, tpa: 65, ftm: 40, fta: 47,
    z03m: 36, z03a: 50, z310m: 13, z310a: 30, z1016m: 7, z1016a: 19, z16xpm: 11, z16xpa: 20 }];
  const lines = [{ name: "Tyrese Maxey", tri: "PHI", gameId: "9", date: "2026-11-08", frac: 0.3, live: true, mp: 11, pts: 9, fgm: 3, fga: 6, tpm: 1, tpa: 3, ftm: 2, fta: 2 }];
  const [moved] = addLiveLines(baked, lines).map((r) => ({ ...r, gp: r.g }));
  assert.equal(moved.gp, 10.3);
  assert.equal(zoneGames(moved), 10);
  assert.equal(zoneMinutes(moved), 370);
  // Same per-game zone value as last night's row: 36/50 at the rim over 10 G,
  // not over 10.3.
  const before = zoneVAVec({ ...baked[0], gp: 10 }, lga);
  const after = zoneVAVec(moved, lga);
  before.forEach((v, i) => close(after[i], v));
  close(after[0], (2 * (36 / 50 - 0.65) * 50) / 10);
});

test("the player index takes the same lines on its season-so-far rows", () => {
  const index = [
    { slug: "wembavi01", name: "Victor Wembanyama", bestVa: 30, careerVa: 40, teams: ["SAS"], seasons: [
      { season: "2025-26", team: "SAS", gp: 70, va: 30, pts: 1800, z03a: 300 },
      { season: "2026-27", team: "SAS", gp: 2, va: 10, vaPerG: 5, partial: true, mp: 60, pts: 50, fga: 35, z03a: 9 },
    ] },
    { slug: "brunsja01", name: "Jalen Brunson", bestVa: 20, careerVa: 20, teams: ["NYK"], seasons: [
      { season: "2025-26", team: "NYK", gp: 70, va: 20, pts: 1900 },
    ] },
  ];
  const out = addLiveLinesToIndex(index, "2026-27", liveLines(GAMES), (row) => row.pts / 2);
  const wemby = out[0].seasons.find((s) => s.season === "2026-27");
  assert.equal(wemby.gp, 2.625);
  assert.equal(wemby.pts, 70);
  assert.equal(wemby.fga, 41);
  assert.equal(wemby.va, 35);
  close(wemby.vaPerG, 13.33);
  // basketball-reference's zones stay where its bake left them, and carry the
  // games and minutes that bake covered.
  assert.equal(wemby.z03a, 9);
  assert.equal(wemby.zoneGp, 2);
  assert.equal(wemby.zoneMp, 60);
  assert.equal(wemby.mp, 70);
  assert.equal(out[0].careerVa, 65);
  assert.equal(out[0].bestVa, 35);
  // Brunson's first game of the season starts his season so far, beside the
  // finished one; Flagg's debut joins as a new player.
  assert.equal(out[1].seasons.find((s) => s.season === "2025-26"), index[1].seasons[0]);
  const brunson = out[1].seasons.find((s) => s.season === "2026-27");
  assert.equal(brunson.gp, 1);
  assert.equal(brunson.partial, true);
  assert.equal(out[1].careerVa, 24);
  assert.equal(index[1].seasons.length, 1);
  assert.deepEqual(out.slice(2).map((pl) => [pl.name, pl.seasons[0].gp]), [["Cooper Flagg", 0.625]]);
  // The index itself is left as it was.
  assert.equal(index[0].seasons[1].gp, 2);
  assert.equal(addLiveLinesToIndex(index, "2026-27", [], () => 0), index);
});

// The regular-season board's totals take in every game gone final since the
// bake (/api/regular-season, seasonToDateWithFinals), so its live feed starts
// later than the player index's (/api/players, the bake alone). A card opened
// from the board ranks the index's row for the same player: laid with the
// board's feed, the index skipped the games in between, and the rankings
// row read 12/31 from three over 5 G while the breakdown above it read the
// board's later games (and AST/36 split the same way). The index takes the feed that
// starts where it stops, and then the two rows are the same row.
test("sameFeed takes only a feed that starts where the index stops", () => {
  const inSeason = { season: "2026-27", through: "2026-12-05" };
  assert.equal(sameFeed(inSeason, { season: "2026-27", through: "2026-12-05", lines: [] }), true);
  // The board's feed after it has folded in two nights of finals.
  assert.equal(sameFeed(inSeason, { season: "2026-27", through: "2026-12-07", lines: [] }), false);
  assert.equal(sameFeed(inSeason, { season: "2025-26", through: "2026-12-05", lines: [] }), false);
  assert.equal(sameFeed(null, { season: "2026-27", through: "2026-12-05" }), false);
  assert.equal(sameFeed(inSeason, null), false);
});

test("the index row and the board row agree once each takes the feed from its own night", () => {
  const blank = { pts: 0, ast: 0, stl: 0, blk: 0, tov: 0, drb: 0, orb: 0, fgm: 0, fga: 0, ftm: 0, fta: 0 };
  const line = (date, frac, s) => ({ ...blank, name: "Tyrese Haliburton", tri: "IND", gameId: date, date, frac, live: frac < 1, ...s });
  // Baked through Dec 5: 5 G, 12/31 from three.
  const baked = { ...blank, mp: 147.72, tpm: 12, tpa: 31, ast: 44 };
  const dec7 = line("2026-12-07", 1, { mp: 33.5, tpm: 6, tpa: 8, ast: 11 });
  const tonight = line("2026-12-08", 0.5, { mp: 16, tpm: 2, tpa: 3, ast: 4 });
  // The board: the bake plus Dec 7's final, then the feed from Dec 7 on.
  const board = addLiveLines([{ name: "Tyrese Haliburton", team: "IND", slug: "halibty01", g: 6,
    ...baked, mp: baked.mp + dec7.mp, tpm: 18, tpa: 39, ast: 55 }], [tonight])[0];
  const index = [{ slug: "halibty01", name: "Tyrese Haliburton", seasons: [{ season: "2026-27", team: "IND", gp: 5, partial: true, ...baked }] }];
  const row = (idx) => idx[0].seasons.find((s) => s.season === "2026-27");
  const vaOf = () => 0;

  // From the index's own night: every game the board has, and no more.
  const fixed = row(addLiveLinesToIndex(index, "2026-27", [dec7, tonight], vaOf));
  for (const k of ["mp", "tpm", "tpa", "ast"]) close(fixed[k], board[k]);
  close(fixed.gp, board.g);

  // The board's feed laid on the index (the old wiring) drops Dec 7.
  const stale = row(addLiveLinesToIndex(index, "2026-27", [tonight], vaOf));
  assert.equal(stale.tpa, board.tpa - dec7.tpa);
  close(stale.gp, board.g - 1);
});
