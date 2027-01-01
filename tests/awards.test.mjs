// The Awards tab's bake (scripts/bake-awards.mjs → app/data/awards.json and
// app/data/award-odds.json).
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "data");
const AWARDS = JSON.parse(fs.readFileSync(path.join(DATA, "awards.json"), "utf8"));
const ODDS = JSON.parse(fs.readFileSync(path.join(DATA, "award-odds.json"), "utf8")).odds;
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
// Under 65 games, only players voters backed for an award the rule covers count:
// they had been ruled eligible.
const VOTING = read("award-voting.json").seasons;
const ruledEligible = (season, slug) => ["mvp", "mip", "dpoy"].some((a) => VOTING[season].voting[a]?.some((v) => v.slug === slug))
  || Object.values(VOTING[season].allNba || {}).flat().includes(slug);
const MIP = AWARDS.mip, MVP = AWARDS.mvp, ROY = AWARDS.roy, NBA = AWARDS.allnba, STAR = AWARDS.allstar;
const col = (board, k) => board.fields.indexOf(k);
const row = (i) => Object.fromEntries(MIP.fields.map((k, j) => [k, MIP.rows[i][j]]));

test("every row carries every field", () => {
  for (const r of MIP.rows) assert.equal(r.length, MIP.fields.length);
});

test("each season's MIP odds sum to one over its qualified players, and the board is in odds order", () => {
  for (const [season, S] of Object.entries(MIP.seasons)) {
    const odds = S.mip.map(([i]) => row(i).mip);
    for (let k = 1; k < odds.length; k++) assert.ok(odds[k] <= odds[k - 1] + 1e-9, `${season} out of order at ${k}`);
    assert.ok(odds.reduce((a, b) => a + b, 0) <= 1 + 1e-3, `${season} odds sum past 1`);
  }
});

test("every winner is on the board at their rank, and the backtest counts them all", () => {
  const winners = Object.values(MIP.seasons).filter((S) => S.winner);
  assert.equal(winners.length, MIP.model.backtest.seasons);
  for (const S of winners) {
    const hit = S.mip.find(([i]) => row(i).slug === S.winner.slug);
    assert.ok(hit, `${S.winner.name} missing`);
    assert.equal(hit[1], S.winner.mip);
  }
  const { top1, top5, top10 } = MIP.model.backtest;
  assert.ok(top1 <= top5 && top5 <= top10 && top10 <= winners.length);
});

test("MIP odds only go to players who finished above zero VA", () => {
  const at = (k) => MIP.fields.indexOf(k);
  for (const [season, S] of Object.entries(MIP.seasons)) {
    for (const [i] of S.mip) {
      const r = MIP.rows[i];
      if (r[at("slug")] === S.winner?.slug) continue;
      // Per game: the season total is rounded, so a hair above zero reads 0.
      assert.ok(r[at("actualPg")] > 0, `${season} ${r[0]} at ${r[at("actualPg")]} VA/G`);
    }
  }
  // Reggie Bullock, 2023-24: -2.4 VA/G, far above a -5.8 projection — not listed.
  assert.ok(!MIP.seasons["2023-24"].mip.some(([i]) => MIP.rows[i][at("slug")] === "bullore01"));
});

test("MIP odds only go to players with enough games, and every winner has them", () => {
  const { ruleSince, minGames, minShare } = MIP.model;
  for (const [season, S] of Object.entries(MIP.seasons)) {
    const lead = Math.max(...read(`regular-season-${season}.json`).players.map((r) => r.g));
    for (const [i] of S.mip) {
      const r = row(i);
      if (season >= ruleSince) assert.ok(r.g >= minGames || ruledEligible(season, r.slug), `${season} ${r.name} ${r.g} G`);
      else assert.ok(r.g >= (lead - 1) * minShare - 0.01, `${season} ${r.name} ${r.g} of ${lead} G`);
    }
    if (S.winner) assert.ok(S.winner.mip, `${season} ${S.winner.name} left out`);
  }
  // Micah Potter, 47 games in 2025-26, led that board when half the leader's games was enough.
  assert.ok(!MIP.seasons["2025-26"].mip.some(([i]) => row(i).name === "Micah Potter"));
  assert.equal(MIP.seasons["2025-26"].winner.mip, 1);
});

test("MIP measures against the higher of the expected line and the best earlier season", () => {
  const { floor } = MIP.model;
  for (let i = 0; i < MIP.rows.length; i++) {
    const r = row(i);
    if (r.bestSeason) assert.ok(r.bestSeason < r.season, `${r.season} ${r.name} best from ${r.bestSeason}`);
    const bar = Math.max(r.projPg, r.bestPg ?? -Infinity);
    if (bar + floor < 1) continue;
    assert.ok(Math.abs(r.ratio - (r.actualPg + floor) / (bar + floor)) < 5e-3, `${r.season} ${r.name}`);
  }
  // Stephen Curry's best season going into 2026-27.
  assert.equal(AWARDS.careerBest.curryst01[0], "2015-16");
});

test("the ratio favours a role player's leap over a star's of the same size", () => {
  const { floor } = MIP.model;
  const ratio = (e, a) => (a + floor) / (e + floor);
  assert.ok(ratio(0, 8) > ratio(17, 25));
});

test("each season's MVP odds sum to one over the field, and its board is the ten likeliest, best first, winner included", () => {
  const at = (k) => col(MVP, k);
  for (const [season, S] of Object.entries(MVP.seasons)) {
    const p = S.rows.map((r) => r[at("p")]);
    // The cards carry the whole field's odds; the board only its top rows.
    const field = Object.values(ODDS[season]).map((o) => o[0]).filter((x) => x != null);
    const total = field.reduce((a, b) => a + b, 0) / 100;
    assert.equal(field.length, S.field, season);
    assert.ok(Math.abs(total - 1) < 1e-2, `${season} odds sum to ${total}`);
    assert.equal(S.rows.length, 10, season);
    const top = S.ranks.slice(0, 9), last = S.ranks[9];
    assert.deepEqual(top, [1, 2, 3, 4, 5, 6, 7, 8, 9], season);
    assert.ok(last === 10 || last === S.winner.rank, `${season} last row is #${last}`);
    for (let k = 1; k < p.length; k++) assert.ok(p[k] <= p[k - 1] + 1e-9);
    if (S.winner) assert.equal(S.rows[S.ranks.indexOf(S.winner.rank)][at("slug")], S.winner.slug);
    if (season >= MVP.model.ruleSince) for (const r of S.rows) assert.ok(r[at("g")] >= MVP.model.minGames || ruledEligible(season, r[at("slug")]), `${season} ${r[0]} under the games rule`);
    if (S.winner) assert.equal(S.rows.find((r) => r[at("pick")] === "MVP")[at("slug")], S.winner.slug);
  }
});

test("players ruled eligible on 64 games are on the 2025-26 MVP board", () => {
  const slugs = MVP.seasons["2025-26"].rows.map((r) => r[col(MVP, "slug")]);
  for (const slug of ["wembavi01", "doncilu01", "cunnica01"]) assert.ok(slugs.includes(slug), slug);
  // Anthony Edwards, 2025-26: short of 65 and no votes, so still off it.
  const edwards = read("regular-season-2025-26.json").players.find((r) => r.slug === "edwaran01");
  assert.ok(edwards.g < 65 && !slugs.includes("edwaran01"));
});

test("a card's odds match the boards, and Go → only points at a listed row", () => {
  for (const [season, bySlug] of Object.entries(ODDS)) {
    for (const [slug, [mvpP, mvpRank, mipP, mipRank, nbaP, nbaRank, starP, starRank]] of Object.entries(bySlug)) {
      if (mvpRank != null) {
        const r = MVP.seasons[season].rows[MVP.seasons[season].ranks.indexOf(mvpRank)];
        assert.equal(r[col(MVP, "slug")], slug);
        assert.ok(Math.abs(r[col(MVP, "p")] * 100 - mvpP) < 1e-6);
      }
      const [royP, royRank] = [bySlug[slug][8], bySlug[slug][9]];
      if (royRank != null && mipRank != null) assert.fail(`${season} ${slug} is both a rookie and on the MIP board`);
      for (const [board, p, rank] of [[NBA, nbaP, nbaRank], [STAR, starP, starRank], [ROY, royP, royRank]]) {
        if (rank == null) continue;
        const S = board.seasons[season], i = S.ranks.indexOf(rank);
        assert.equal(S.rows[i][col(board, "slug")], slug);
        assert.ok(Math.abs(S.rows[i][col(board, "p")] * 100 - p) < 1e-6);
      }
      if (mipRank != null) assert.ok(MIP.seasons[season].mip.some(([i, rank]) => rank === mipRank && row(i).slug === slug));
      if (mipP != null && mipRank == null) assert.ok(mipP >= 0.5);
    }
  }
});

test("All-NBA and All-Star odds add up to each season's places, and every pick is on the board", () => {
  for (const [label, board] of [["All-NBA", NBA], ["All-Star", STAR]]) {
    for (const [season, S] of Object.entries(board.seasons)) {
      const shown = S.rows.map((r) => r[col(board, "p")]);
      assert.ok(shown.reduce((a, b) => a + b, 0) <= S.places + 1e-6, `${label} ${season} odds past the places`);
      for (let k = 1; k < S.ranks.length; k++) assert.ok(S.ranks[k] > S.ranks[k - 1]);
    }
    assert.ok(board.model.backtest.rate > 0.5, `${label} hit rate ${board.model.backtest.rate}`);
  }
  for (const S of Object.values(NBA.seasons)) {
    const picked = S.rows.filter((r) => r[col(NBA, "pick")]).length;
    assert.ok(picked === 10 || picked === 15 || picked === 0, `All-NBA picks ${picked}`);
  }
});

test("All-Star odds read the games before the picks wherever there are box scores", () => {
  const at = (season, slug) => STAR.seasons[season].rows.find((r) => r[col(STAR, "slug")] === slug);
  for (const [season, S] of Object.entries(STAR.seasons)) {
    assert.equal(!!S.through, season >= "1999-00", season);
    if (!S.through) continue;
    assert.ok(S.through > `${season.slice(0, 4) * 1 + 1}-01-20` && S.through < `${season.slice(0, 4) * 1 + 1}-02-20`, `${season} ${S.through}`);
    for (const r of S.rows) assert.ok(r[col(STAR, "picks")][0] > 0 && r[col(STAR, "picks")][0] <= r[col(STAR, "g")], `${season} ${r[0]}`);
  }
  // Durant, 2014-15: picked on 21 of his 27 games.
  assert.equal(at("2014-15", "duranke01")[col(STAR, "picks")][0], 21);
  assert.ok(STAR.model.backtest.rate >= 0.72, `All-Star hit rate ${STAR.model.backtest.rate}`);
});

test("each season's ROY odds are best first, and every winner is a rookie on the board", () => {
  for (const [season, S] of Object.entries(ROY.seasons)) {
    const p = S.rows.map((r) => r[col(ROY, "p")]);
    assert.ok(p.reduce((a, b) => a + b, 0) <= 1 + 1e-3, `${season} odds past 1`);
    for (let k = 1; k < p.length; k++) assert.ok(p[k] <= p[k - 1] + 1e-9);
    if (S.winner) for (const slug of S.winner.slugs) assert.ok(S.rows.some((r) => r[col(ROY, "slug")] === slug && r[col(ROY, "pick")] === "ROY"), `${season} ${slug}`);
  }
  assert.ok(!ROY.seasons["1980-81"], "the first season can't tell rookies apart");
  assert.ok(ROY.model.backtest.top1 >= 30);
  // Minutes per game is scaled by games played, so a short call-up with a big
  // minutes average can't top the board (Zavier Simpson, 4 games, 2021-22).
  for (const [season, S] of Object.entries(ROY.seasons)) assert.ok(S.rows[0][col(ROY, "g")] >= 20, `${season} ${S.rows[0][0]}`);
});
