// The 2026-27 Look Ahead: the model (app/lib/projection-model.js), its bake
// (app/data/projection-2026-27.json), and the route that places it on rosters.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allStarBeta, allStarOdds, canReachMinGames,
  allNbaTeams, leagueContext, poolTeams, projectPlayer, projectRookie, projectWins, simulateAwards, vaPlus, mipOdds, AWARD_MIN_GAMES,
} from "../app/lib/projection-model.js";
import { lgaForSeason, valueAdd } from "../app/scoring.js";
import { parseShareParams } from "../app/lib/share-params.js";
import { normalizeName } from "../app/lib/format.js";
import { applyInjury, gamesMissed, mergeInjuries, parseEspnInjuries, withInjuries } from "../app/lib/injuries.js";

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "data");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
const PROJ = read("projection-2026-27.json");

test("the bake is what the model computes from the baked seasons", () => {
  const seasons = ["2020-21", "2021-22", "2022-23", "2023-24", "2024-25", "2025-26"];
  const rows = Object.fromEntries(seasons.map((s) => [s, read(`regular-season-${s}.json`).players]));
  const ctx = Object.fromEntries(seasons.map((s) => [s, leagueContext(rows[s].filter((r) => r.g > 0 && r.mp > 0))]));
  for (const slug of ["jokicni01", "gilgesh01", "wembavi01", "tatumja01", "halibty01"]) {
    const baked = PROJ.players.find((p) => p.slug === slug);
    const history = seasons.map((s) => ({ season: s, row: rows[s].find((r) => r.slug === slug), ctx: ctx[s] })).filter((h) => h.row).slice(-5); // the last five appearances
    const missed = history.at(-1).season === "2025-26" ? 0 : 1;
    const proj = projectPlayer(history, baked.exp, PROJ.params, ctx["2025-26"], missed);
    assert.equal(proj.g, baked.row.g, slug);
    assert.ok(Math.abs(proj.row.pts - baked.row.pts) < 0.06, `${slug} pts`);
    assert.ok(Math.abs(valueAdd(proj.row, lgaForSeason("2025-26")) - baked.va) < 0.06, `${slug} va`);
  }
});

test("a lost season reads as an injury, not as who the player is", () => {
  const p = (slug) => PROJ.players.find((x) => x.slug === slug);
  // Tatum: 72-76 games for years, then 16 back from an Achilles tear.
  // Kessler: 74, 64, 58, then 5. Same lost last season, different histories.
  assert.equal(p("tatumja01").lostLast, true);
  assert.equal(p("kesslwa01").lostLast, true);
  assert.ok(p("tatumja01").row.g > p("kesslwa01").row.g + 3, `${p("tatumja01").row.g} vs ${p("kesslwa01").row.g}`);
  // And it's the healthy years' minutes, not the lost year's, that carry over.
  assert.ok(p("tatumja01").mpg > p("kesslwa01").mpg + 5);
});

test("a season missed entirely isn't invisible", () => {
  // Haliburton tore an Achilles in the 2025 Finals and missed all of 2025-26:
  // the data has no row for that year, so the history just ends at 2024-25.
  const hali = PROJ.players.find((x) => x.slug === "halibty01");
  assert.equal(hali.missedLast, true);
  // Projected from 2024-25 as if nothing happened: 69 games at 32.7
  // minutes; full-season returners have come back well short of that.
  assert.ok(hali.row.g < 65, `${hali.row.g} games`);
  assert.ok(hali.va < hali.last.va, `${hali.va} vs ${hali.last.va}`);
  // The rust adjustment was fit, and moves rates down rather than up.
  const r = PROJ.params.gap.rate;
  assert.ok(PROJ.params.gap.n > 50);
  assert.ok(Object.values(r).reduce((a, b) => a + b, 0) / Object.keys(r).length < 1.02);
});

test("a projected line is internally consistent", () => {
  for (const p of PROJ.players.slice(0, 50)) {
    const r = p.row;
    assert.ok(r.g >= 1 && r.g <= 82, p.name);
    assert.ok(Math.abs(r.mp / r.g - p.mpg) < 0.1, `${p.name} minutes`);
    assert.ok(r.tpm <= r.tpa && r.fgm <= r.fga && r.ftm <= r.fta, `${p.name} makes ≤ attempts`);
    // Points come from the shots, never on their own.
    assert.ok(Math.abs(r.pts - (2 * (r.fgm - r.tpm) + 3 * r.tpm + r.ftm)) < 0.5, `${p.name} points`);
  }
});

test("the backtest beats repeating last season", () => {
  const bt = PROJ.backtest;
  assert.ok(bt.corr > bt.corrNaive);
  assert.ok(bt.mae < bt.maeNaive);
});

test("award simulations are seeded, and their odds add up", () => {
  const field = PROJ.players.slice(0, 120).map((p) => ({ key: p.slug, g: p.row.g, va: p.va, mpg: p.mpg }));
  const a = simulateAwards(field, PROJ.mvp.model, PROJ.pool, { sims: 300 });
  const b = simulateAwards(field, PROJ.mvp.model, PROJ.pool, { sims: 300 });
  assert.deepEqual(a, b);
  const mvp = a.reduce((s, r) => s + r.mvp, 0);
  const allNba = a.reduce((s, r) => s + r.allNba, 0);
  assert.ok(Math.abs(mvp - 1) < 1e-9, `MVP odds sum to ${mvp}`);
  assert.ok(Math.abs(allNba - 15) < 1e-9, `All-NBA odds sum to ${allNba}`);
});

test("All-NBA teams go by VA+ per game among players who can still reach 65 games", () => {
  const field = Array.from({ length: 20 }, (_, i) => ({ key: `p${i}`, vpg: 10 - i / 4, canQualify: true }));
  // Out in front, with 17 missed and then 18: the last game he can afford.
  const teams = (missed) => allNbaTeams([...field, { key: "star", vpg: 22.8, canQualify: canReachMinGames(14, 82 - 14 - missed) }]);
  assert.deepEqual(teams(17).map((t) => t.length), [5, 5, 5]);
  assert.equal(teams(17)[0][0].key, "star");
  assert.ok(!teams(18).flat().some((r) => r.key === "star"));
  assert.deepEqual(teams(18).flat().map((r) => r.key), field.slice(0, 15).map((r) => r.key));
});

test("a player who can't reach 65 games is never on the ballot", () => {
  const field = [
    { key: "star", g: 30, va: 2000, mpg: 36 },
    ...Array.from({ length: 20 }, (_, i) => ({ key: `p${i}`, g: 82, va: 500 - i, mpg: 34 })),
  ];
  // A pool that never adds games: the projection is the outcome.
  const pool = [[[0, 1]], [[0, 1]], [[0, 1]], [[0, 1]]];
  const star = simulateAwards(field, PROJ.mvp.model, pool, { sims: 200 }).find((r) => r.key === "star");
  assert.ok(30 < AWARD_MIN_GAMES);
  assert.equal(star.mvp, 0);
  assert.equal(star.allNba, 0);
});

test("ROY goes only to rookies", () => {
  const field = PROJ.players.slice(0, 120).map((p, i) => ({ key: p.slug, g: p.row.g, va: p.va, mpg: p.mpg, rookie: i % 10 === 0 }));
  const res = simulateAwards(field, PROJ.mvp.model, PROJ.pool, { sims: 300, roy: { beta: [0.8, 4.8] } });
  const roy = res.reduce((s, r) => s + r.roy, 0);
  assert.ok(Math.abs(roy - 1) < 1e-9, `ROY odds sum to ${roy}`);
  res.forEach((r, i) => { if (!field[i].rookie) assert.equal(r.roy, 0); });
});

test("All-Star odds fill 24 places, 12 a conference, in order of VA+ per team game", () => {
  const model = { pool: 80, stages: read("awards.json").allstar.model.stages };
  const field = Array.from({ length: 120 }, (_, i) => ({ key: `p${i}`, conf: i % 3 ? "W" : "E", x: 16 - i / 6 }));
  const odds = allStarOdds(field, model, 0.6, 24), sum = (k, c) => field.reduce((s, p) => s + (!c || p.conf === c ? odds.get(p.key)?.[k] || 0 : 0), 0);
  assert.ok(Math.abs(sum("all") - 24) < 1e-6);
  for (const c of ["W", "E"]) assert.ok(Math.abs(sum("conf", c) - 12) < 1e-6);
  assert.equal(odds.size, 80);
  for (let i = 1; i < 80; i++) assert.ok(odds.get(`p${i}`).all <= odds.get(`p${i - 1}`).all);
  // Later in the season the same lead is worth more.
  assert.ok(allStarOdds(field, model, 1, 24).get("p0").all > allStarOdds(field, model, 0.2, 24).get("p0").all);
  const b = model.stages.map((s) => s.beta);
  assert.equal(allStarBeta(model.stages, 0), 0);
  assert.equal(allStarBeta(model.stages, 0.4), b[1]);
  assert.equal(allStarBeta(model.stages, 1), b.at(-1));
  assert.ok(Math.abs(allStarBeta(model.stages, 0.5) - (b[1] + b[2]) / 2) < 1e-9);
});

test("MIP reads only the games played against the preseason bar, never a rookie", () => {
  const mip = { beta: 21.78, floor: 20 };
  const players = [
    // Expected 2 VA/G, at 8 so far: the clear improver.
    { key: "leap", g: 10, va: 80, e: 2 },
    // Right on their bar.
    { key: "flat", g: 10, va: 50, e: 5 },
    // A rookie well over anything: no MIP.
    { key: "rook", g: 10, va: 150, e: 0, rookie: true },
    // Far over the bar but below zero: doesn't count yet.
    { key: "neg", g: 10, va: -10, e: -10 },
    // Far over the bar in under half the leader's games: doesn't count yet.
    { key: "few", g: 4, va: 80, e: -2 },
    // Far over the bar, but too many games missed to reach 65.
    { key: "out", g: 8, va: 80, e: -2, canQualify: false },
    // No preseason line: not a candidate.
    { key: "none", g: 10, va: 120, e: null },
  ];
  const odds = mipOdds(players, mip);
  assert.ok(Math.abs([...odds.values()].reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.ok(!odds.has("rook") && !odds.has("none"));
  assert.equal(odds.get("neg"), 0);
  assert.equal(odds.get("few"), 0);
  assert.equal(odds.get("out"), 0);
  assert.ok(odds.get("leap") > 0.9, `leap ${odds.get("leap")}`);
  // The same two players, scored by hand.
  const u = (va, g, e) => mip.beta * Math.log((va / g + mip.floor) / (e + mip.floor));
  assert.ok(Math.abs(odds.get("leap") - 1 / (1 + Math.exp(u(50, 10, 5) - u(80, 10, 2)))) < 1e-12);
});

test("a return to an old peak is not improvement: MIP's bar is the career best when that is higher", () => {
  const mip = { beta: 22, floor: 20 };
  const players = [
    // Projected at 11, at 21 so far, once a 30: back toward an old peak.
    { key: "vet", g: 20, va: 420, e: 11, best: 30 },
    // Projected at 10, at 17 so far, never better than 9: the improver.
    { key: "young", g: 20, va: 340, e: 10, best: 9 },
  ];
  const odds = mipOdds(players, mip);
  assert.ok(odds.get("young") > 0.95, `young ${odds.get("young")}`);
  // Without the career best the order flips.
  const blind = mipOdds(players.map((p) => ({ ...p, best: null })), mip);
  assert.ok(blind.get("vet") > blind.get("young"));
});

test("the range can be reported on another baseline than the ballot", () => {
  const pool = [[[0, 1]], [[0, 1]], [[0, 1]], [[0, 1]]];
  const [r] = simulateAwards([{ key: "a", g: 70, va: 700, rangeVa: 560, mpg: 34 }], PROJ.mvp.model, pool, { sims: 20 });
  assert.equal(r.vaLo, 560);
  assert.equal(r.vaHi, 560);
});

test("the route falls back to the baked teams when rosters can't be fetched", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  try {
    const { GET } = await import("../app/api/projections/route.js");
    const d = await (await GET()).json();
    assert.equal(d.rosters, "baked");
    // Everyone but the reported out-for-the-season, who are named instead.
    const out = Object.values(d.injuredOut).flat().length;
    assert.ok(out > 0);
    // (Once the season is under way, players with no projection who have
    // played join the board too, flagged `unprojected`; they are not baked.)
    assert.equal(d.players.filter((p) => !p.unprojected).length + out, PROJ.players.length);
    assert.equal(d.injuries, "reported");
    // Every row comes back pooled, with the projection-alone kept beside it.
    assert.ok(d.players.every((p) => Number.isFinite(p.va)));
    assert.ok(d.players.filter((p) => !p.unprojected).every((p) => p.solo && p.pool));
    // A traded player's "2TM" isn't a team to file anyone under.
    assert.ok(d.players.every((p) => p.team === null || !/^(TOT|\dTM)$/.test(p.team)));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the route reads the Now column from ESPN's standings, the box scores when it can't", async () => {
  const realFetch = globalThis.fetch;
  const TEAMS = ["ATL", "BOS", "BKN", "CHA", "CHI", "CLE", "DAL", "DEN", "DET", "GS", "HOU", "IND", "LAC", "LAL", "MEM", "MIA", "MIL", "MIN", "NO", "NY", "OKC", "ORL", "PHI", "PHX", "POR", "SAC", "SA", "TOR", "UTAH", "WSH"];
  const entry = (abbreviation, i) => ({ team: { abbreviation }, stats: [{ name: "wins", value: 9 - (i % 10) }, { name: "losses", value: i % 10 }, { name: "playoffSeed", value: (i % 15) + 1 }] });
  const body = { children: [{ standings: { entries: TEAMS.slice(0, 15).map(entry) } }, { standings: { entries: TEAMS.slice(15).map((a, i) => entry(a, i + 15)) } }] };
  try {
    const { GET } = await import("../app/api/projections/route.js");
    globalThis.fetch = async (url) => {
      if (String(url).includes("/standings")) return { ok: true, json: async () => body };
      throw new Error("offline");
    };
    const live = (await (await GET()).json()).inSeason;
    assert.ok(live, "the season so far is baked");
    assert.deepEqual(live.standings.GSW, { w: 0, l: 9, seed: 10 });
    assert.deepEqual(live.standings.HOU, { w: 9, l: 0, seed: 11 });
    assert.equal(Object.keys(live.standings).length, 30);
    globalThis.fetch = async () => { throw new Error("offline"); };
    const off = (await (await GET()).json()).inSeason;
    assert.equal(off.standings, null);
    assert.ok(Object.keys(off.records).length > 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

const SEASON = { seasonStart: "2026-10-20", seasonEnd: "2027-04-11", schedule: 82 };

test("injuries: games missed run with the calendar", () => {
  assert.equal(gamesMissed("2026-10-01", SEASON), 0);
  assert.equal(gamesMissed("2027-05-01", SEASON), 82);
  const mid = gamesMissed("2027-01-15", SEASON);
  assert.ok(mid > 35 && mid < 47, `${mid}`);
});

test("injuries: the per-game line stays, the season shrinks", () => {
  const row = { g: 70, mp: 2240, pts: 1400, ast: 350, stl: 70, blk: 35, tov: 140, drb: 420, orb: 70, fgm: 520, fga: 1100, tpm: 140, tpa: 380, ftm: 220, fta: 270 };
  const r = applyInjury(row, 41);
  assert.equal(r.g, 35); // the same 70-of-82 availability over the 41 left
  assert.ok(Math.abs(r.mp / r.g - row.mp / row.g) < 0.1);
  assert.ok(Math.abs(r.pts / r.g - row.pts / row.g) < 0.1);
  assert.equal(applyInjury(row, 82).g, 0);
  assert.equal(applyInjury(row, 0), row);
});

test("injuries: DiVincenzo is projected for the end of the season only", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  try {
    const { GET } = await import("../app/api/projections/route.js");
    const d = await (await GET()).json();
    const healthy = PROJ.players.find((p) => p.name === "Donte DiVincenzo");
    const dd = d.players.find((p) => p.name === "Donte DiVincenzo");
    assert.ok(dd.injury && dd.injury.missed > 50, JSON.stringify(dd.injury));
    assert.ok(dd.row.g < healthy.row.g / 2, `${dd.row.g} vs ${healthy.row.g}`);
    assert.equal(dd.injury.healthyG, healthy.row.g);
    // Out for the season: off the board, named under the team.
    assert.ok(!d.players.some((p) => p.name === "Ariel Hukporti"));
    assert.ok(Object.values(d.injuredOut).flat().some((x) => x.name === "Ariel Hukporti"));
    // Every injury takes games off the player's preseason line. (Not off the
    // season line: one who is back can play his way past the healthy estimate.)
    for (const p of d.players.filter((x) => x.injury)) {
      const g = (p.preseason || p).row.g;
      assert.ok(g < p.injury.healthyG, `${p.name}: ${g} vs ${p.injury.healthyG}`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("injuries: ESPN's feed is read, and the newer report wins", () => {
  const feed = { injuries: [{ displayName: "Team", injuries: [
    { status: "Out", date: "2026-10-15T18:00Z", athlete: { displayName: "Donte DiVincenzo" }, details: { type: "Achilles", side: "Right", returnDate: "2027-02-01" } },
    { status: "Out", date: "2026-10-01T18:00Z", athlete: { displayName: "Brandon Ingram" }, details: { type: "Achilles", returnDate: "2026-11-01" } },
    { status: "Out", date: "2026-10-15T18:00Z", athlete: { displayName: "Some Center" }, details: { type: "Knee", fantasyStatus: { abbreviation: "OFS" } } },
    { status: "Day-To-Day", date: "2026-10-15T18:00Z", athlete: { displayName: "Tyrese Haliburton" }, details: { type: "Ankle" } },
  ] }] };
  const live = parseEspnInjuries(feed);
  assert.equal(live.length, 3); // day-to-day isn't an absence to plan around
  assert.equal(live.find((e) => e.name === "Some Center").out, "season");
  const merged = mergeInjuries(read("injuries.json"), live);
  assert.equal(merged.get(normalizeName("Donte DiVincenzo")).return, "2027-02-01"); // newer than the list
  assert.equal(merged.get(normalizeName("Brandon Ingram")).return, "2026-12-01"); // older than the list
  const [p] = withInjuries([{ name: "Some Center", row: { g: 60, mp: 1500 }, va: 100 }], merged, SEASON);
  assert.equal(p.row.g, 0);
});

test("a Look Ahead link parses", () => {
  assert.equal(parseShareParams({ season: "2026-27" }).season, "2026-27");
});

test("live rosters move players to their current team, by name", async () => {
  const TEAMS = ["ATL","BOS","BKN","CHA","CHI","CLE","DAL","DEN","DET","GS","HOU","IND","LAC","LAL","MEM","MIA","MIL","MIN","NO","NY","OKC","ORL","PHI","PHX","POR","SAC","SA","TOR","UTAH","WSH"];
  const jokic = PROJ.players.find((p) => p.slug === "jokicni01");
  const sga = PROJ.players.find((p) => p.slug === "gilgesh01");
  const [first, ...rest] = sga.name.split(" ");
  const rosters = {
    // Jokić "traded" to Boston; SGA listed under a longer given name.
    BOS: [jokic.name.normalize("NFD").replace(/[̀-ͯ]/g, "")],
    OKC: [`${first}aun ${rest.join(" ")}`],
    SA: ["Brand New Rookie"],
    // Same initial and surname as Drew Peterson, who's on no roster here.
    UTAH: ["Darryn Peterson"],
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = u.endsWith("/teams")
      ? { sports: [{ leagues: [{ teams: TEAMS.map((abbreviation, i) => ({ team: { id: String(i + 1), abbreviation } })) }] }] }
      : { athletes: (rosters[TEAMS[Number(u.match(/teams\/(\d+)\/roster/)[1]) - 1]] || ["Filler Player"]).map((fullName) => ({ fullName })) };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const { GET } = await import("../app/api/projections/route.js");
    const d = await (await GET()).json();
    assert.equal(d.rosters, "live");
    const by = Object.fromEntries(d.players.map((p) => [p.slug, p.team]));
    assert.equal(by.jokicni01, "BOS");
    assert.equal(by.gilgesh01, "OKC");
    // On no roster in this mock — but he has played 2026-27 games for San
    // Antonio, and the box scores place him there (app/api/_lib/in-season.js).
    assert.equal(by.wembavi01, "SAS");
    assert.deepEqual(d.unprojected.SAS, ["Brand New Rookie"]);
    // The guard: Darryn's UTA roster line must not pull Drew to Utah by
    // initial and surname. Where Drew does land depends on the baked box
    // scores (he has played 2026-27 games), so the test pins only that it
    // is not Utah.
    assert.notEqual(by.peterdr01, "UTA");
    const dp = d.players.find((p) => p.name === "Darryn Peterson");
    assert.ok(dp?.rookie && dp.team === "UTA" && dp.pick === 2, JSON.stringify(dp));
  } finally {
    globalThis.fetch = realFetch;
  }
});

// A league of 30 identical teams, one of them with two extra high-usage
// players (the 76ers question): ten rotation players each, same minutes.
function league({ stackedUsage = 1 } = {}) {
  const line = (u) => ({ g: 70, mp: 70 * 24, fga: 70 * 10 * u, fgm: 70 * 4.7 * u, tpa: 70 * 3.5 * u, tpm: 70 * 1.3 * u, fta: 70 * 2.5 * u, ftm: 70 * 2 * u, tov: 70 * 1.4 * u, ast: 70 * 2.5, drb: 70 * 3.5, orb: 70 * 1, stl: 70, blk: 35, pts: 0 });
  const players = [];
  for (let t = 0; t < 30; t++) {
    for (let k = 0; k < 10; k++) {
      const hot = t === 0 && k < 2;
      players.push({ team: `T${t}`, row: line(hot ? stackedUsage : 1), hot, k });
    }
  }
  return players;
}

test("team context: no teammates, no effect; β = 0 changes nothing", () => {
  const ps = league({ stackedUsage: 2 });
  const zero = poolTeams(ps, { min: 0, usg: 0, ast: 0, drb: 0, orb: 0 });
  ps.forEach((p, i) => assert.equal(zero[i].fga, p.row.fga));
  // A balanced league is at its own median: everyone's multiplier is 1.
  const even = poolTeams(league(), PROJ.params.pool);
  assert.ok(even.every((r) => Math.abs(r.fga - league()[0].row.fga) < 1e-9));
});

test("team context: a roster crowded with usage gives some of it back", () => {
  const ps = league({ stackedUsage: 2 });
  const out = poolTeams(ps, { min: 0, usg: 0.6, ast: 0, drb: 0, orb: 0, usgDelta: 1 });
  const star = out[0], role = out[5], elsewhere = out[15];
  assert.ok(star.fga < ps[0].row.fga, "the stacked stars shoot less");
  assert.ok(role.fga < ps[5].row.fga, "so do their teammates");
  assert.equal(elsewhere.fga, ps[15].row.fga, "other teams untouched");
  // With δ, the heavier user cedes a smaller share than the role player.
  assert.ok(star.fga / ps[0].row.fga > role.fga / ps[5].row.fga);
  // Makes follow attempts; points are rebuilt from them.
  assert.ok(Math.abs(star.fgm / star.fga - ps[0].row.fgm / ps[0].row.fga) < 1e-9);
  assert.ok(Math.abs(star.pts - (2 * (star.fgm - star.tpm) + 3 * star.tpm + star.ftm)) < 1e-9);
});

test("the fitted pooling is real but partial, and usage pools hardest", () => {
  const p = PROJ.params.pool;
  for (const k of ["min", "usg", "ast", "drb", "orb"]) assert.ok(p[k] >= 0 && p[k] < 1, k);
  assert.ok(p.usg >= p.drb && p.usg >= p.orb);
  // On held-out 2025-26 it improved the usage rate for players on new teams.
  const r = PROJ.backtest.rates.usg;
  assert.ok(r.movedPooled < r.movedSolo);
});

const RK = PROJ.params.rookie;
const DRAFT = fs.existsSync(path.join(DATA, "draft-picks.json")) ? read("draft-picks.json").years : {};
const thisDraft = DRAFT[PROJ.draftYear] || [];
const NO_RK = !RK && "no rookie model fit (drafts or college seasons not baked)";

test("rookies: draft night beats calling everyone an average rookie", { skip: NO_RK }, () => {
  const b = RK.backtest;
  assert.ok(b.players >= 100, `${b.players} rookies in the backtest`);
  assert.ok(b.mae < b.maeNaive, `${b.mae} vs ${b.maeNaive}`);
  assert.ok(b.lottery.mae < b.lottery.maeNaive, `lottery ${b.lottery.mae} vs ${b.lottery.maeNaive}`);
  assert.ok(b.corr > 0.3);
  // An earlier pick means more minutes, in both models.
  for (const m of [RK.pickOnly, RK.college].filter(Boolean)) assert.ok(m.mpg.at(-1) < 0, "log pick lowers minutes");
});

test("rookies: a projected line is a consistent NBA line, and the top pick out-projects the last", { skip: NO_RK }, () => {
  const college = PROJ.collegeSeason ? read(`college-${PROJ.collegeSeason}.json`).players.filter((r) => r.mp > 0) : [];
  const cctx = college.length ? leagueContext(college) : null;
  const lineOf = (d) => {
    const c = college.find((r) => r.name === d.name);
    return projectRookie(c && RK.college ? { college: c, cctx, years: 1, pick: d.pick } : { college: null, pick: d.pick }, RK, PROJ.ctx);
  };
  const first = thisDraft.find((d) => d.pick === 1), last = thisDraft.find((d) => d.pick === 60) || thisDraft.at(-1);
  const a = lineOf(first), z = lineOf(last);
  for (const p of [a, z]) {
    const r = p.row;
    assert.ok(r.g >= 1 && r.g <= 82 && p.mpg >= 4 && p.mpg <= 36);
    assert.ok(r.tpm <= r.tpa && r.fgm <= r.fga && r.ftm <= r.fta);
    assert.ok(Math.abs(r.pts - (2 * (r.fgm - r.tpm) + 3 * r.tpm + r.ftm)) < 1e-6);
  }
  assert.ok(a.mpg > z.mpg, `${first.name} ${a.mpg} min vs ${last.name} ${z.mpg}`);
});

test("rookies: the pick sets the minutes, the college season the shape of the line", { skip: (NO_RK || !RK.profile) && "no profile model fit" }, () => {
  const college = read(`college-${PROJ.collegeSeason}.json`).players.filter((r) => r.mp > 0);
  const cctx = leagueContext(college);
  // Two made-up college seasons with the same minutes: one a rim protector,
  // one a passer, each drafted 5th.
  const base = { gp: 30, mp: 900, pts: 400, fgm: 150, fga: 320, tpm: 20, tpa: 60, ftm: 80, fta: 110, drb: 150, orb: 50, ast: 60, stl: 25, blk: 25, tov: 50 };
  const big = projectRookie({ college: { ...base, blk: 90, ast: 30 }, cctx, pick: 5 }, RK, PROJ.ctx);
  const passer = projectRookie({ college: { ...base, blk: 8, ast: 180 }, cctx, pick: 5 }, RK, PROJ.ctx);
  const pickOnly = projectRookie({ college: null, pick: 5 }, RK, PROJ.ctx);
  assert.equal(big.model, "profile");
  assert.equal(pickOnly.model, "pick");
  assert.equal(big.mpg, pickOnly.mpg);
  assert.equal(big.row.g, pickOnly.row.g);
  assert.ok(big.row.blk > 2 * passer.row.blk, `${big.row.blk} vs ${passer.row.blk} blocks`);
  assert.ok(passer.row.ast > 2 * big.row.ast, `${passer.row.ast} vs ${big.row.ast} assists`);
});

test("rookies on live rosters: the pick, college if undrafted, or unprojected", { skip: NO_RK || (!thisDraft.length && "this year's draft not baked") }, async () => {
  // Matched the way the route matches: normalized ("Mikel Brown Jr." is the
  // college file's "Mikel Brown").
  const college = new Set(read(`college-${PROJ.collegeSeason}.json`).players.map((r) => normalizeName(r.name)));
  const withCollege = thisDraft.find((d) => d.pick <= 10 && college.has(normalizeName(d.name)));
  const noCollege = thisDraft.find((d) => !college.has(normalizeName(d.name)));
  const TEAMS = ["ATL","BOS","BKN","CHA","CHI","CLE","DAL","DEN","DET","GS","HOU","IND","LAC","LAL","MEM","MIA","MIL","MIN","NO","NY","OKC","ORL","PHI","PHX","POR","SAC","SA","TOR","UTAH","WSH"];
  const rosters = { CHI: [withCollege.name, ...(noCollege ? [noCollege.name] : []), "Undrafted Overseas Signee"] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = u.endsWith("/teams")
      ? { sports: [{ leagues: [{ teams: TEAMS.map((abbreviation, i) => ({ team: { id: String(i + 1), abbreviation } })) }] }] }
      : { athletes: (rosters[TEAMS[Number(u.match(/teams\/(\d+)\/roster/)[1]) - 1]] || ["Filler Player"]).map((fullName) => ({ fullName })) };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const { GET } = await import("../app/api/projections/route.js");
    const d = await (await GET()).json();
    const a = d.players.find((p) => p.name === withCollege.name);
    // Drafted with a college season: minutes from the pick, stats from the
    // pick and college (the profile model), the college line shown beside it.
    assert.ok(a && a.rookie && a.team === "CHI" && a.pick === withCollege.pick && a.model === "profile" && a.last?.college);
    assert.ok(a.pool && a.solo, "rookies take part in the team context");
    if (noCollege) {
      const b = d.players.find((p) => p.name === noCollege.name);
      assert.ok(b && b.rookie && b.pick === noCollege.pick && !b.last, "a drafted rookie with no college season gets the pick-only model");
    }
    assert.deepEqual(d.unprojected.CHI, ["Undrafted Overseas Signee"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("team context: the possession split favors the heavier user when α > 1", () => {
  const ps = league({ stackedUsage: 2 });
  const base = { min: 0, usg: 0.6, ast: 0, drb: 0, orb: 0, usgDelta: 0 };
  const flat = poolTeams(ps, { ...base, usgAlpha: 1 });
  const bent = poolTeams(ps, { ...base, usgAlpha: 1.3 });
  const usage = (r) => r.fga + 0.475 * r.fta + r.tov;
  const team = (out) => out.slice(0, 10).reduce((a, r) => a + usage(r), 0);
  // The split moves possessions; it doesn't create them.
  assert.ok(Math.abs(team(flat) - team(bent)) < 1e-6);
  assert.ok(usage(bent[0]) > usage(flat[0]), "the stacked star takes more");
  assert.ok(usage(bent[5]) < usage(flat[5]), "the role player takes less");
  // And the fitted α is the mild, above-one bend the data chose.
  assert.ok(PROJ.params.pool.usgAlpha >= 1 && PROJ.params.pool.usgAlpha < 1.5);
});

test("stars keep their minutes: quality, not just career stage, sets them", () => {
  const p = (slug) => PROJ.players.find((x) => x.slug === slug);
  // A top player's projected minutes sit near what they've been playing, not
  // several below it — the stage curve alone took 3+ minutes off Jokić.
  for (const slug of ["jokicni01", "gilgesh01"]) {
    const x = p(slug), last = x.last.mp / x.last.g;
    assert.ok(Math.abs(x.mpg - last) < 2.5, `${x.name} ${x.mpg} vs ${last.toFixed(1)}`);
  }
  // And the quality term is capped, so nobody is projected past 40.
  assert.ok(PROJ.players.every((x) => x.mpg <= 40));
});

test("wins: the league still adds up, and the model beats last season's record", { skip: !PROJ.wins && "team records not baked" }, () => {
  const W = PROJ.wins;
  assert.ok(W.rmseWins < W.rmseLastRecord && W.rmseLastRecord < W.rmseConstant, JSON.stringify(W));
  assert.ok(W.a > 0 && W.b > 0 && W.rho > 0 && W.rho <= 1);
  // Thirty teams, last records all .500: the projections average 41 wins.
  const teams = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`T${i}`, { vaPlus: [300 + 20 * i, 200, 100, 50, 0, -20], lastPct: 0.5 }]));
  const out = projectWins(W, teams);
  const total = Object.values(out).reduce((a, x) => a + x.wins, 0);
  assert.ok(Math.abs(total - 30 * 41) < 1e-6, `total ${total}`);
  // A better best player means more wins; a better record coming in, too.
  assert.ok(out.T29.wins > out.T0.wins);
  const better = projectWins(W, { ...teams, T0: { ...teams.T0, lastPct: 0.7 } });
  assert.ok(better.T0.wins > out.T0.wins);
});

test("wins: projected defense is baked for every returning player", () => {
  assert.ok(PROJ.players.every((p) => Number.isFinite(p.dpm)));
  assert.ok(vaPlus(100, 0.1, 1000) === 200);
});

test("the All-Star window stops at the picks, and closes once they're made", async () => {
  const { withSeasonToDate } = await import("../app/api/_lib/in-season.js");
  const { ALL_STAR_PICKS } = await import("../app/lib/awards.js");
  const { through: last } = ALL_STAR_PICKS["2026-27"];
  const model = JSON.parse(fs.readFileSync(new URL("../app/data/in-season-model.json", import.meta.url)));
  const line = { mp: 30, pts: 25, ast: 5, stl: 1, blk: 0, tov: 2, drb: 5, orb: 1, fgm: 9, fga: 18, tpm: 3, tpa: 8, ftm: 4, fta: 5 };
  const star = PROJ.players[0];
  const game = (date) => ({ date, home: { tri: "BOS", score: 110 }, away: { tri: "NYK", score: 100 }, box: { home: { tri: "BOS", players: [{ name: star.name, ...line }] }, away: { tri: "NYK", players: [] } } });
  const at = (dates, injury) => {
    const games = dates.map(game), n = dates.length;
    const ytd = { name: star.name, team: "BOS", g: n, ...Object.fromEntries(Object.entries(line).map(([k, v]) => [k, v * n])) };
    const toDate = { season: "2026-27", through: dates.at(-1), games, players: [ytd], records: { BOS: { g: n } } };
    return withSeasonToDate([{ ...star, team: "BOS", injury }], toDate, model, PROJ)[0].picks;
  };
  // Only what has been played, whatever an injury still costs.
  const now = at(["2026-12-01", "2026-12-03"], { toMiss: 10 });
  assert.deepEqual([now.g, now.teamGames, now.mp], [2, 2, 60]);
  // Two games by the picks, one after: only the two count.
  const after = at(["2026-12-01", last, "2027-03-01"]);
  assert.deepEqual([after.g, after.teamGames, after.mp, after.row.g], [2, 2, 60, 2]);
});

test("the season in progress is scored against this season's league, as on Season Leaders", async () => {
  const { withSeasonToDate } = await import("../app/api/_lib/in-season.js");
  const { lgaForSeason, valueAdd } = await import("../app/scoring.js");
  const model = JSON.parse(fs.readFileSync(new URL("../app/data/in-season-model.json", import.meta.url)));
  const star = PROJ.players[0];
  const y = { g: 25, mp: 900, pts: 627, ast: 130, stl: 25, blk: 5, tov: 82, drb: 85, orb: 18, fgm: 206, fga: 438, tpm: 60, tpa: 166, ftm: 155, fta: 175 };
  const toDate = { season: "2026-27", through: "2026-12-26", games: [], players: [{ ...y, name: star.name, slug: star.slug, team: "BOS" }], records: { BOS: { g: 31 } } };
  const p = withSeasonToDate([{ ...star, team: "BOS" }], toDate, model, PROJ)[0];
  const own = valueAdd(y, lgaForSeason("2026-27"));
  assert.ok(Math.abs(own - valueAdd(y, lgaForSeason(PROJ.base))) > 1, "the two leagues price him differently");
  assert.ok(Math.abs(p.ytdVa - own) <= 0.051 && Math.abs(p.picks.va - own) <= 0.051);
  // The projected season too, so it's the games played plus the games left.
  // The preseason line keeps the league it was projected in.
  assert.ok(Math.abs(p.va - (p.ytdVa + p.restVa)) < 3, `${p.va} vs ${p.ytdVa} + ${p.restVa}`);
  assert.equal(p.preseason.va, star.va);
});

test("the games already played carry this season's defense", async () => {
  const { withSeasonToDate } = await import("../app/api/_lib/in-season.js");
  const { defVAInfo } = await import("../app/lib/defense-math.js");
  const { lgaForSeason } = await import("../app/scoring.js");
  const model = JSON.parse(fs.readFileSync(new URL("../app/data/in-season-model.json", import.meta.url)));
  const star = PROJ.players[0];
  const y = { g: 20, mp: 700, pts: 500, ast: 120, stl: 30, blk: 10, tov: 50, drb: 120, orb: 20, fgm: 180, fga: 360, tpm: 60, tpa: 160, ftm: 80, fta: 100 };
  const toDate = { season: "2026-27", through: "2026-12-01", games: [], players: [{ ...y, name: star.name, slug: star.slug, team: "BOS" }], records: { BOS: { g: 20 } } };
  const defs = { "2026-27": { inProgress: true, rs: { [star.slug]: 104 }, team: Object.fromEntries(["BOS", "NYK", "LAL", "GSW", "DEN", "OKC", "SAS", "HOU"].map((t) => [t, { drtg: 114, stlpm: 0.03, blkpm: 0.02, g: 20 }])) } };
  const run = (d) => withSeasonToDate([{ ...star, team: "BOS" }], toDate, model, PROJ, d)[0].ytdDva;
  const want = defVAInfo({ ...y, slug: star.slug, team: "BOS" }, y.mp, lgaForSeason("2026-27"), defs, "2026-27").dva;
  assert.ok(want > 0 && Math.abs(run(defs) - want) <= 0.051);
  // No rating yet: null, and the page falls back to the projected defense.
  assert.equal(run({}), null);
});
