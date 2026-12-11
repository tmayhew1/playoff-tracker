#!/usr/bin/env node
// Legacy rankings — the leverage-weighted all-time board.
//
//   node scripts/legacy-report.mjs                     # default dials
//   node scripts/legacy-report.mjs --alpha 1 --omega 0
//   node scripts/legacy-report.mjs --top 40 --no-rs
//   node scripts/legacy-report.mjs --player jamesle01 --player jordami01
//   node scripts/legacy-report.mjs --sweep alpha    # or --sweep omega
//   node scripts/legacy-report.mjs --verify
//
// The board also ships as the Legacy tab (/api/legacy), which ranks the same
// careers from the same join — buildCareers lives in app/api/_lib/careers.js so
// there is only one of it. This script stays the sharper instrument: dial
// sweeps, per-player breakdowns, and --verify, none of which the tab exposes.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCareers } from "../app/api/_lib/careers.js";
import {
  gameLeverage, bracketShape, swing, cLI, gameWeight, rsCLI, rsGamesFor, anchorCLI,
  seriesGameWeight, seriesShare, EXPECTED_SERIES_GAMES, ALPHA_DEFAULT, OMEGA_DEFAULT,
} from "../app/lib/leverage.js";
import { rankLegacy, dialSweep, PEAK_SEASONS_DEFAULT } from "../app/lib/legacy.js";
import { lgaForSeason, baselineCoverage } from "../app/scoring.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "app", "data");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));

// Mirrors normalizeName in app/lib/format.js closely enough for the --player
// lookup; slugs cover all but a handful of rows.
const norm = (s) => (s || "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/[^a-z ]/g, "").trim();


// --- Build careers ----------------------------------------------------------
// The join itself is app/api/_lib/careers.js, shared with /api/legacy. Reading
// from DATA rather than process.cwd() keeps the script runnable from anywhere.

function build() {
  const built = buildCareers({ dataDir: DATA });
  if (built.skipped.length) {
    console.error(`  note: ${built.skipped.length} season(s) skipped — incomplete baseline: `
      + built.skipped.map((s) => `${s.season} (${s.missing.join(", ")})`).join("; "));
  }
  return built;
}


// --- Output -----------------------------------------------------------------

const fmt = (n, w = 8, d = 0) => n.toLocaleString("en-US", {
  minimumFractionDigits: d, maximumFractionDigits: d }).padStart(w);

function printBoard(board, { top, alpha, omega, includeRS, firstSeason }) {
  console.log(`\n=== Legacy — top ${top} `
    + `(alpha ${alpha}, omega ${omega}, `
    + `regular season ${includeRS ? "in" : "out"}) ===\n`);
  console.log("  #  player                     legacy   peak/g  raw/g   sns  span         games");
  console.log("  " + "-".repeat(83));
  board.slice(0, top).forEach((p, i) => {
    console.log(`${String(i + 1).padStart(3)}. ${(p.name + (p.truncated ? " *" : "")).padEnd(24)}`
      + `${fmt(p.total, 9)} ${fmt(p.peak, 8, 2)} ${fmt(p.peakRaw, 7, 2)} `
      + `${String(p.seasonCount).padStart(4)}  ${p.span}  ${fmt(p.careerGames, 6)}`);
  });
  if (board.slice(0, top).some((p) => p.truncated)) {
    console.log(`\n  * career reaches ${firstSeason}, the first season on record — it may`
      + ` extend earlier, in which case this is measuring only part of it.`);
  }
}

function printPlayer(p) {
  console.log(`\n--- ${p.name}  (${p.span}, ${p.seasonCount} seasons, ${p.careerGames} games) ---`);
  console.log(`    legacy ${p.total.toFixed(0)}`
    + ` · peak/g ${p.peak.toFixed(2)} (raw ${p.peakRaw.toFixed(2)})`);
  console.log("    rank  season     LVA        PO       RS");
  for (const s of p.seasons) {
    console.log(`    ${String(s.rank).padStart(4)}  ${s.season}  ${fmt(s.lva, 8, 1)}`
      + `${fmt(s.poLVA, 9, 1)}${fmt(s.rsLVA, 9, 1)}`);
  }
}


// --- Verification -----------------------------------------------------------

function verify({ players, seasons }) {
  let fail = 0;
  const ok = (name, cond, detail = "") => {
    if (cond) console.log(`  ok   ${name}${detail ? "  " + detail : ""}`);
    else { fail++; console.log(`  FAIL ${name}  ${detail}`); }
  };
  const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

  console.log("TIER 1 — leverage math, no data");
  {
    const A = anchorCLI(4, 7);
    ok("anchor (depth 4, best-of-7) = 0.0390625", close(A, 0.0390625));
    for (const [a, b, n, want] of [[0,0,7,0.3125],[1,1,7,0.375],[2,0,7,0.25],[2,2,7,0.5],
                                   [3,3,7,1],[3,0,7,0.125],[0,0,5,0.375],[0,0,3,0.5]]) {
      ok(`swing(${a},${b},bo${n}) = ${want}`, close(swing(a, b, n), want));
    }
    // The orderings the metric exists to produce.
    const w = (a, b, rho) => gameWeight(cLI(a, b, 7, rho), 0.5, A);
    ok("R2 G1 outranks R1 G5 at 2-2", cLI(0,0,7,2) > cLI(2,2,7,3),
      `${cLI(0,0,7,2).toFixed(4)} > ${cLI(2,2,7,3).toFixed(4)}`);
    ok("R1 G7 outranks R2 G1", cLI(3,3,7,3) > cLI(0,0,7,2),
      `${cLI(3,3,7,3).toFixed(4)} > ${cLI(0,0,7,2).toFixed(4)}`);
    ok("w(R1 G1) = 1 by construction", close(w(0,0,3), 1));
    ok("w(R2 G1) = sqrt 2", close(w(0,0,2), Math.SQRT2, 1e-12));
    ok("w(Finals G1) = 2 sqrt 2", close(w(0,0,0), 2 * Math.SQRT2, 1e-12));
    ok("w(Finals G7) = 5.059644", close(w(3,3,0), 5.059644256269407, 1e-12));
    ok("rsGamesFor lockout 2011-12 = 66", rsGamesFor("2011-12") === 66);
    ok("cLI_RS (82 games, depth 4) = 0.0625/82", close(rsCLI("2015-16", 4), 0.0625 / 82));
    ok("w_RS = 0.1396861", close(gameWeight(rsCLI("2015-16", 4), 0.5, A), 0.13968605915391563, 1e-12));
    ok("alpha = 0 flattens every weight", gameWeight(cLI(3,3,7,0), 0, A) === 1);
  }

  console.log("\nTIER 2 — bracket reconstruction across every season");
  {
    let depthBad = [], inexact = [], labelBad = [], boBad = [], orphans = 0, rows = 0;
    const boSeen = new Set();
    for (const season of seasons) {
      const hist = read(`history-${season}.json`);
      const shape = bracketShape(hist.series);
      if (shape.depth !== 4) depthBad.push(`${season}:${shape.depth}`);
      if (!shape.exact) inexact.push(season);
      const y = Number(season.slice(0, 4));
      const wantR1 = y <= 1982 ? 3 : y <= 2001 ? 5 : 7;
      hist.series.forEach((ser, i) => {
        boSeen.add(shape.bestOf[i]);
        if (`r${shape.round[i]}` !== ser.round) labelBad.push(`${season} ${ser.teams.join("-")}`);
        const want = shape.round[i] === 1 ? wantR1 : 7;
        if (shape.bestOf[i] !== want) boBad.push(`${season} r${shape.round[i]} bo${shape.bestOf[i]}`);
      });
      const lev = gameLeverage(hist.series);
      for (const p of read(`leaderboard-${season}.json`).players) {
        for (const g of p.games || []) {
          rows++;
          if (!lev.map.has(`${g.gameId}|${p.team}`)) orphans++;
        }
      }
    }
    ok("every bracket is 4 rounds deep", depthBad.length === 0, depthBad.join(" "));
    ok("every bracket resolves exactly (one terminal series)", inexact.length === 0, inexact.join(" "));
    ok("baked round labels match the derivation", labelBad.length === 0,
      labelBad.slice(0, 5).join(", "));
    ok("series lengths follow the era rule (bo3 -> bo5 -> bo7)", boBad.length === 0,
      boBad.slice(0, 5).join(", "));
    ok("only best-of 3/5/7 appear", [...boSeen].sort().join(",") === "3,5,7", [...boSeen].join(","));
    ok(`every player-game resolves a leverage entry (${rows} rows)`, orphans === 0, `${orphans} orphans`);
  }

  console.log("\nTIER 2b — in-progress brackets (the live-route fallback)");
  {
    const h = read("history-2015-16.json");
    // Round 1 complete, nothing later started.
    const a = bracketShape(h.series.slice(0, 8));
    ok("opening round alone reads as round 1",
      !a.exact && a.depth === 4 && a.round.every((r) => r === 1), a.round.join(","));
    // Round 1 complete, round 2 two games in.
    const b = bracketShape([...h.series.slice(0, 8),
      ...h.series.slice(8, 12).map((x) => ({ ...x, games: x.games.slice(0, 2) }))]);
    ok("round 2 in progress reads as 1,1,...,2,2,2,2",
      !b.exact && b.round.slice(0, 8).every((r) => r === 1)
        && b.round.slice(8).every((r) => r === 2), b.round.join(","));
    ok("in-progress series are treated as best-of-7",
      b.bestOf.every((n) => n === 7));
    // One game into the postseason, nothing decided at all.
    const c = bracketShape(h.series.slice(0, 8).map((x) => ({ ...x, games: x.games.slice(0, 1) })));
    ok("one game in, everything is still round 1",
      !c.exact && c.round.every((r) => r === 1), c.round.join(","));
  }

  console.log("\nTIER 4 — dial identities");
  {
    // Series pricing: the stake is the series', so the length it ran only
    // decides how many games share it. These are the identities that keeps
    // dominance from being charged for.
    const total = (n) => seriesGameWeight(3, 4, n, 0.5) * n;
    ok("a series carries the same total however long it ran",
      close(total(4), total(7), 1e-12) && close(total(4), total(5), 1e-12),
      `${total(4).toFixed(6)} = ${total(5).toFixed(6)} = ${total(7).toFixed(6)}`);
    ok("a round-1 series of expected length prices its games at 1",
      close(seriesGameWeight(3, 4, EXPECTED_SERIES_GAMES, 0.5), 1, 1e-12));
    ok("closing out in 4 is worth more per game than grinding to 7",
      seriesGameWeight(3, 4, 4, 0.5) > seriesGameWeight(3, 4, 7, 0.5),
      `${seriesGameWeight(3, 4, 4, 0.5).toFixed(3)} > ${seriesGameWeight(3, 4, 7, 0.5).toFixed(3)}`);
    ok("each round is sqrt(2) on the one before, as before",
      close(seriesGameWeight(2, 4, 5, 0.5) / seriesGameWeight(3, 4, 5, 0.5), Math.SQRT2, 1e-12));
    ok("alpha=0 flattens the rounds but keeps the concentration",
      seriesGameWeight(0, 4, 5, 0) === seriesGameWeight(3, 4, 5, 0)
        && seriesGameWeight(3, 4, 4, 0) > seriesGameWeight(3, 4, 7, 0));
  }
  {
    // The omega split. Everything above prices the series outcome-blind; these
    // are the identities that decide how that price is divided between the two
    // teams, and the reason the split exists at all — a sweep used to pay its
    // loser exactly what it paid its winner, at the top of the round's range.
    const W = (n, wins, lam = 0.5) => seriesGameWeight(3, 4, n, 0.5, wins, lam);
    let conserved = true;
    for (const lam of [0, 0.25, 0.5, 0.75, 1]) {
      for (const n of [4, 5, 6, 7]) {
        if (!close(seriesShare(4, n, lam) + seriesShare(n - 4, n, lam), 1, 1e-12)) conserved = false;
        if (!close(W(n, 4, lam) * n + W(n, n - 4, lam) * n, 2 * EXPECTED_SERIES_GAMES, 1e-9)) conserved = false;
      }
    }
    ok("the two teams' shares sum to 1, so the series pot is conserved", conserved,
      `${(W(4, 4) * 4 + W(4, 0) * 4).toFixed(4)} at every length and omega`);
    ok("omega = 0 is exactly the even split it replaces",
      [4, 5, 6, 7].every((n) => [4, n - 4].every((wins) =>
        close(W(n, wins, 0), seriesGameWeight(3, 4, n, 0.5), 1e-12))));
    ok("an unresolved series falls back to the even split",
      close(seriesGameWeight(3, 4, 6, 0.5, null), seriesGameWeight(3, 4, 6, 0.5), 1e-12));
    let mono = true;
    for (const ra of [0, 1, 2, 3]) {
      for (const n of [4, 5, 6, 7]) {
        if (!(seriesGameWeight(ra, 4, n, 0.5, 4) > seriesGameWeight(ra, 4, n, 0.5, n - 4))) mono = false;
      }
    }
    ok("a win always outprices the loss it was, every round and length", mono);
    ok("winning early still concentrates: 4 beats 7 per game and in total",
      W(4, 4) > W(7, 4) && W(4, 4) * 4 > W(7, 4) * 7,
      `${(W(4, 4) * 4).toFixed(2)} > ${(W(7, 4) * 7).toFixed(2)}`);
    ok("losing early no longer pays: being swept trails being taken to 7",
      W(4, 0) < W(7, 3) && W(4, 0) * 4 < W(7, 3) * 7,
      `${W(4, 0).toFixed(3)} < ${W(7, 3).toFixed(3)} per game`);
    // The defect this dial exists to fix, stated as the number it was.
    ok("a swept team's game no longer outprices a Game 7 of the same round",
      W(4, 0) < W(7, 3),
      `${W(4, 0).toFixed(3)} vs ${W(7, 3).toFixed(3)}, `
      + `was ${seriesGameWeight(3, 4, 4, 0.5).toFixed(3)} vs ${seriesGameWeight(3, 4, 7, 0.5).toFixed(3)}`);

    // The ladder the quadratic tilt exists to produce: eight outcomes, strictly
    // descending from a sweep to being swept, with the win/loss boundary — the
    // one result that says the teams were even — the smallest step of the eight.
    const OUT = [[4, 4], [4, 5], [4, 6], [4, 7], [3, 7], [2, 6], [1, 5], [0, 4]];
    const series = OUT.map(([wins, n]) => W(n, wins) * n);
    const steps = series.slice(1).map((v, i) => series[i] - v);
    console.log("    series worth, round-1 pot: "
      + OUT.map(([wins, n], i) => `${wins}-${n - wins} ${series[i].toFixed(2)}`).join("  "));
    ok("the eight outcomes descend strictly, sweep to swept",
      steps.every((d) => d > 0), steps.map((d) => d.toFixed(2)).join(" "));
    ok("losing in 7 is the smallest step down, not the largest",
      steps[3] === Math.min(...steps),
      `${steps[3].toFixed(3)} vs ${Math.min(...steps.filter((_, i) => i !== 3)).toFixed(3)} next`);
    ok("and it is a slight one: under a tenth of the ladder's range",
      steps[3] / (series[0] - series[7]) < 0.1,
      `${(100 * steps[3] / (series[0] - series[7])).toFixed(1)}%`);
    // The ends are untouched by the reshaping — the same 8.72 and 2.91 the
    // linear split priced them at, so omega still reads the way it did.
    ok("a sweep and being swept are priced exactly as before",
      close(series[0], 2 * EXPECTED_SERIES_GAMES * 0.75, 1e-9)
        && close(series[7], 2 * EXPECTED_SERIES_GAMES * 0.25, 1e-9),
      `${series[0].toFixed(2)} / ${series[7].toFixed(2)}`);
    ok("omega = 1 hands a sweep the whole pot and the swept team none",
      close(seriesShare(4, 4, 1), 1, 1e-12) && close(seriesShare(0, 4, 1), 0, 1e-12));
    // Shorter series are on the same footing: the margin is quoted against the
    // clinching number, so a 3-0 in a best-of-5 is a sweep and prices like one.
    ok("a best-of-5 sweep prices like a best-of-7 sweep",
      close(seriesShare(3, 3, 0.5), seriesShare(4, 4, 0.5), 1e-12));
    ok("and a best-of-5 descends strictly too",
      [[3, 3], [3, 4], [3, 5], [2, 5], [1, 4], [0, 3]]
        .map(([wins, n]) => seriesShare(wins, n, 0.5))
        .every((v, i, a) => i === 0 || a[i - 1] > v));
  }
  {
    // The volume axis is a plain sum, and that is worth asserting rather than
    // assuming: the fold that used to sit here is gone, so a career is exactly
    // its seasons and a bad season costs exactly what it was.
    const pl = players.find((p) => p.slug === "jamesle01");
    const one = rankLegacy([pl], { alpha: 0.5, omega: 0.5, includeRS: true })[0];
    ok("a career total is the sum of its seasons",
      close(one.total, one.seasons.reduce((t, r) => t + r.lva, 0), 1e-9),
      one.total.toFixed(1));
    ok("seasons come back best first", one.seasons.every(
      (r, i) => i === 0 || one.seasons[i - 1].lva >= r.lva));
    ok("and are ranked in that order",
      one.seasons.every((r, i) => r.rank === i + 1));
    // Order-independence and linearity, the two properties a sum has that the
    // fold did not: nothing about a season depends on where it lands in a sort.
    const shuffled = rankLegacy(
      [{ ...pl, seasons: [...pl.seasons].reverse() }],
      { alpha: 0.5, omega: 0.5, includeRS: true })[0];
    ok("the order the seasons arrive in cannot change the total",
      close(one.total, shuffled.total, 1e-9));
  }

  console.log("\nTIER 3 — LeBron 2015-16, hand-checkable");
  {
    const lbj = players.find((p) => p.slug === "jamesle01");
    const s = lbj.seasons.find((r) => r.season === "2015-16");
    const fin = s.games.filter((g) => g.round === 4)
      .sort((x, y) => x.gameId.localeCompare(y.gameId));
    const w = (g) => seriesGameWeight(g.roundsAfter, s.depth, g.seriesGames, 0.5, g.seriesWins);
    console.log("    game  state  seriesGames  wins  weight   VA      leveraged");
    fin.forEach((g, i) => {
      console.log(`    G${i + 1}    ${g.a}-${g.b}    ${String(g.seriesGames).padStart(8)}  `
        + `${String(g.seriesWins).padStart(4)}  `
        + `${w(g).toFixed(4)}   ${g.va.toFixed(2)}   ${(w(g) * g.va).toFixed(1)}`);
    });
    ok("Cleveland is recorded as having won it 4-3",
      fin.every((g) => g.seriesWins === 4 && g.seriesGames === 7));
    ok("every game of the series still weighs the same",
      fin.every((g) => close(w(g), w(fin[0]), 1e-12)), w(fin[0]).toFixed(4));
    ok("a 7-game Finals won still prices below a Finals swept in 4",
      w(fin[0]) < seriesGameWeight(0, 4, 4, 0.5, 4),
      `${w(fin[0]).toFixed(3)} < ${seriesGameWeight(0, 4, 4, 0.5, 4).toFixed(3)}`);
    // The stake, times the winning side's share of a 4-3. The margin is one
    // game against a clinch of four, so d = 1/4 and the tilt is omega*d|d| =
    // 0.5/16; doubled because the pot is quoted against an even split.
    const share = 2 * 0.5 * (1 + 0.5 * (1 / 4) * (1 / 4));
    ok("the series totals what its stake says, times the winner's share",
      close(w(fin[0]) * fin.length, 2 * Math.SQRT2 * EXPECTED_SERIES_GAMES * share, 1e-9),
      (w(fin[0]) * fin.length).toFixed(4));
    const flatPO = s.games.reduce((t, g) => t + g.va, 0);
    // 448.83 before assists were repriced on κ_FG (6de74a3); the price
    // contraction lowers every above-median passer, LeBron included.
    ok("playoff VA sums to 442.43", close(flatPO, 442.43, 0.01), flatPO.toFixed(2));
  }

  console.log("\nTIER 5 — leverage generalizes to other bracket shapes");
  {
    // The backfill targets eras with shallower brackets and shorter series.
    // Nothing on disk exercises those, so assert the math directly.
    const mk = (rounds) => { // rounds: array of [teamA, teamB, winsA, winsB]
      let day = 0;
      return rounds.map(([a, b, wa, wb]) => ({
        teams: [a, b],
        games: [...Array(wa + wb)].map((_, i) => {
          day++;
          const aWins = i < wa;
          return { gameCode: String(20000101 + day),
            home: { tri: a, score: aWins ? 100 : 90 },
            away: { tri: b, score: aWins ? 90 : 100 } };
        }),
      }));
    };
    // A two-round, best-of-7 bracket (the 1950s shape).
    const two = bracketShape(mk([["A","B",4,1],["C","D",4,2],["A","C",4,3]]));
    ok("2-round bracket reads depth 2", two.depth === 2 && two.exact, `depth ${two.depth}`);
    ok("2-round rounds are 1,1,2", two.round.join(",") === "1,1,2", two.round.join(","));
    ok("its Finals G7 is still the maximum leverage",
      close(cLI(3, 3, 7, two.roundsAfter[2]), 1));
    ok("its opening game anchors to 1",
      close(gameWeight(cLI(0, 0, 7, two.roundsAfter[0]), 0.5, two.anchor), 1));
    // A bye: A skips round 1 and enters in round 2.
    const bye = bracketShape(mk([["B","C",3,1],["A","B",4,0],["A","D",4,2],["A","E",4,3]]));
    ok("a bye team's first series is not round 1",
      bye.round[1] === 2 && bye.round[0] === 1, bye.round.join(","));
    ok("best-of-5 opening round is detected", bye.bestOf[0] === 5, `bo${bye.bestOf[0]}`);
    // Depth changes what an opener is worth, which is why the anchor is
    // per season: without it a 2-round era would price ~4x a 4-round one.
    ok("a 2-round opener is worth 4x a 4-round one, before anchoring",
      close(cLI(0, 0, 7, 1) / cLI(0, 0, 7, 3), 4));
    ok("and exactly the same after it",
      close(gameWeight(cLI(0, 0, 7, 1), 0.5, anchorCLI(2, 7)),
            gameWeight(cLI(0, 0, 7, 3), 0.5, anchorCLI(4, 7))));
  }

  console.log("\nTIER 7 — baseline coverage (spec §9.5)");
  {
    const bad = seasons.filter((s) => !baselineCoverage(lgaForSeason(s)).complete);
    ok("every scored season prices all ten categories", bad.length === 0, bad.join(", "));
    // The guard must actually fire on the seasons the backfill will meet.
    const c = baselineCoverage(lgaForSeason("1971-72"));
    ok("1971-72 is correctly refused (no rebound split)",
      !c.complete && c.missing.includes("D Rebounds"), c.missing.join(", "));
    // The era map (spec §7.4.6): each era withholds exactly what the league
    // did not record, and nothing else. A zero 3-point line is an era, not a
    // gap, so it never refuses a season.
    const same = (c, cats) => c.missing.length === cats.length && cats.every((k) => c.missing.includes(k));
    const POSS_PRICED = ["Steals", "Blocks", "Turnovers", "D Rebounds", "O Rebounds"];
    const c52 = baselineCoverage(lgaForSeason("1951-52"));
    ok("1951-52 prices points, shooting and assists only", same(c52, POSS_PRICED), c52.missing.join(", "));
    const c74 = baselineCoverage(lgaForSeason("1973-74"));
    ok("1973-74 prices all but turnovers (team turnovers count possessions)", same(c74, ["Turnovers"]), c74.missing.join(", "));
    const c78 = baselineCoverage(lgaForSeason("1977-78"));
    ok("1977-78 prices all ten (player turnovers begin)", c78.complete, c78.missing.join(", "));
    const c79 = baselineCoverage(lgaForSeason("1978-79"));
    ok("1978-79 is not refused for its missing 3-point line", c79.complete, c79.missing.join(", "));
  }

  console.log(fail ? `\n${fail} FAILURE(S)` : "\nALL PASS");
  return fail;
}


// --- CLI --------------------------------------------------------------------

function main(argv) {
  const arg = (name, dflt) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
  };
  const has = (name) => argv.includes(`--${name}`);

  const alpha = Number(arg("alpha", ALPHA_DEFAULT));
  const omega = Number(arg("omega", OMEGA_DEFAULT));
  const includeRS = !has("no-rs");
  const top = Number(arg("top", 25));
  const minGames = Number(arg("min-games", 400));
  const peakSeasons = Number(arg("peak-seasons", PEAK_SEASONS_DEFAULT));

  const built = build();
  const opts = { alpha, omega, includeRS, peakSeasons, minSeasons: 1, minGames };

  if (has("verify")) process.exit(verify(built) ? 1 : 0);

  const wanted = argv.reduce((acc, a, i) =>
    (a === "--player" ? [...acc, argv[i + 1]] : acc), []);

  if (has("sweep")) {
    const dial = arg("sweep", "alpha");
    // Both dials run 0..1: omega is a share, and alpha above 1 is raw leverage
    // rather than a compression of it.
    const range = { from: 0, to: 1 };
    const held = { alpha, omega };
    delete held[dial];
    const sw = dialSweep(built.players.filter((p) =>
      p.seasons.length >= 3), { ...opts, dial, ...range, topN: Number(arg("top", 12)) });
    console.log(`\n=== rank vs ${dial} (others held at `
      + `${Object.entries(held).map(([k, v]) => `${k} ${v}`).join(", ")}) ===\n`);
    const head = sw.xs.filter((_, i) => i % 5 === 0);
    console.log("  player".padEnd(26) + head.map((x) => x.toFixed(2).padStart(6)).join(""));
    for (const s of sw.series) {
      console.log("  " + s.name.padEnd(24)
        + s.ranks.filter((_, i) => i % 5 === 0).map((r) => String(r).padStart(6)).join(""));
    }
    if (sw.crossings.length) {
      console.log(`\n  crossings (${sw.crossings.length}):`);
      const nameOf = new Map(sw.series.map((s) => [s.slug, s.name]));
      for (const c of sw.crossings) {
        console.log(`    ${dial} = ${c.x.toFixed(4)}  ${nameOf.get(c.above)}`
          + ` overtakes ${nameOf.get(c.below)}`);
      }
    } else console.log("\n  no crossings among the tracked players over this range.");
    return;
  }

  const board = rankLegacy(built.players, opts);

  if (wanted.length) {
    for (const w of wanted) {
      const p = board.find((x) => x.slug === w) || board.find((x) => norm(x.name) === norm(w));
      if (!p) { console.log(`\n  no player matching "${w}"`); continue; }
      printPlayer(p);
      console.log(`    board rank: ${board.indexOf(p) + 1}`);
    }
    return;
  }

  printBoard(board, { top, alpha, omega, includeRS, firstSeason: built.seasons[0] });
  console.log(`\n  ${board.length} players qualified `
    + `(>= 3 seasons, >= ${minGames} games); peak axis = best ${peakSeasons} seasons.`);
  console.log("  Legacy is the seasons added up — no fold, no per-season multiplier.");
}

main(process.argv.slice(2));
