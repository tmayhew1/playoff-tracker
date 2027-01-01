#!/usr/bin/env node
// Bake the Awards tab (app/components/awards-view.js) and the award odds the
// player cards show (app/components/award-boxes.js):
//
//   app/data/awards.json       the MVP, MIP, ROY, All-NBA and All-Star boards
//   app/data/award-odds.json   each player-season's odds for all five, by slug
//
//   npm run bake:awards         (after npm run fit:projections, and with
//                                app/data/award-voting.json baked by
//                                scripts/R/fetch_award_voting.R)
//
// --- MVP --------------------------------------------------------------------------
// A conditional logit on season VA+ (VA plus the D-rating term), on an 82-game
// footing, over each season's MVP_FIELD best players plus anyone who drew a
// vote (from 2023-24 on, only those eligible under the 65-game rule), fit on every
// winner since 1980-81. VA+ beat plain VA held out a season at a time (real
// MVP ranked #1 in 24 of 46 seasons against 22). Fitting to the full vote share
// instead of the winner was tested too: with one input the order can't change,
// and the odds came out flatter and less calibrated to who wins, so the vote
// share is shown on the board rather than fit. The board lists MVP_SHOWN
// players: the likeliest, with the real winner in the last row when the model
// had him lower (Steve Nash, 2004-05).
//
// --- ROY ----------------------------------------------------------------------------
// A conditional logit on two numbers, season VA+ (per 82 games) and minutes per
// game, over every player in his first NBA season, fit on the top vote-getter
// of each Rookie of the Year ballot since 1981-82 (co-winners share the
// weight). 1980-81 is where the data starts, so it can't tell rookies from
// veterans and has no board. Minutes carry the role a rookie was given, which
// voters weigh. They're scaled down for a rookie who played fewer than half as
// many games as the season's leader, or a 4-game call-up at 43 minutes a game
// tops the board (Zavier Simpson, 2021-22). Held out a season at a time this
// ranked the real winner first in 40 of 45 seasons (mean winner odds 57%),
// against 37 (50%) for raw minutes per game and 30 for VA+ alone; any cutoff
// from a quarter to two-thirds of the leader's games did about as well.
// Points per game, games played and plain VA added nothing beside them.
//
// --- All-NBA ------------------------------------------------------------------------
// Each player's chance of being selected: a logistic on season VA+ (per 82
// games), with each season's intercept set so the odds add up to the real
// number of places (10 before 1988-89, 15 after). VA+ beat plain VA, VA per
// game, games, and combinations of them, and filling by position (2 G, 2 F,
// 1 C a team before 2023-24) added nothing.
//
// --- All-Star -----------------------------------------------------------------------
// The same logistic, but on the games before the picks: All-Stars are chosen
// midseason, so what a player does after that can't count. Each season's box
// scores (public/regular-season-games, 1999-00 on) are cut ALL_STAR_LEAD_DAYS
// before the game, and the input is VA+ to that night per team game played by
// then. Defense uses the season's D Rating, which has no midseason cut.
//
// Is a strong rate over 20 to 25 games enough? Of the picks since 1999-00, 4%
// had played under 25 games and one in ten under 31. But fewer games did cost
// players. Tested a season at a time, held out (597 places, log-likelihood):
//
//   VA+ per team game (this)                        435 hits   -775
//   VA+ per game played, and share of team games    427        -793
//   the same, with the share counted only to 60%    420        -824
//   VA+ per game played, in full from 20 games      417        -821
//   VA+ per game played, in full from 25 games      418        -818
//
// so a cutoff past which only the rate matters puts too many short seasons on
// the team. Seasons before 1999-00 have no box scores here: they're scored on
// the whole season, per scheduled game, and not fit on. Neither are seasons
// whose roster parsed short (the tournament format from 2025).
//
// For the season under way the Look Ahead reads the same number on the games
// played so far, with nothing projected. A slope is fit at each fifth of the
// way to the picks (STAR_STAGES), since a few weeks say less than half a season.
// With 31 team games played, that found 411 of the 597 held out, against 415
// when the games left before the picks were projected and added; with 10
// played, 362 against 382. Projecting helps early and is worth little by
// January, and odds on the season as played are the ones a fan can check.
//
// --- MIP --------------------------------------------------------------------------
// Every regular season since 1981-82, each returning player's actual VA beside
// what the Look Ahead model (app/lib/projection-model.js) would have projected
// for them the summer before, and a Most Improved Player model fit on every
// winner since 1985-86.
//
// The projection is the shipped one: the baked constants in
// projection-<next>.json, each player projected from the seasons before the
// target, placed on the roster they actually played for and team-pooled, and
// priced against the previous season's league, the way the Look Ahead
// backtest prices it. Those constants were fit on these same seasons, so this
// is a little kinder to the model than a true out-of-sample run.
//
// The MIP model is a conditional logit — one winner per season — on a single
// number, the per-game ratio
//
//     (actual VA/G + c) / (bar + c)
//
// where the bar is the higher of the expected VA/G and the VA/G of the
// player's best earlier season (mipBar). The projection reads three seasons
// back, so against it alone a star returning to form looks like a leap; the
// career best is what makes it one or not. Of 41 winners only Julius Randle
// (2020-21) finished below his. A best season counts only if the player played
// at least a quarter as many games as that season's leader (any cutoff from
// none to half did about as well), and only from 1980-81 on, where the data
// starts. Held out a season at a time, the bar put the winner in the top five
// in 30 of 41 seasons, against 23 for the projection alone (mean winner odds
// 8.0% against 5.3%). A second coefficient on the career best, a flag or a
// penalty for falling short of it, and years of experience were each tested
// beside the projection and did no better.
//
// The model runs over players who played enough games and finished the season
// above zero VA — a player still below average isn't the league's most
// improved, however far below expectation they started (Reggie Bullock 2023-24:
// -7.4 to -2.4 VA/G led the board before this rule). Every winner since 1985-86
// cleared both.
//
// Enough games: from 2023-24 on, the league's own 65-game rule (eligibleFor:
// it lets in players ruled eligible on fewer, like Alperen Sengun on 63 in
// 2023-24). Before the rule, MIP_MIN_SHARE of the games of
// the season's leader. Winners have always played: the fewest is Ja Morant's 57
// of 82 (70%) in 2021-22, then Jimmy Butler's 65 of 83 (78%), and 22 of 850
// vote-getters fell under this cutoff. Held out a season at a time, against
// the half-the-leader cutoff used before:
//
//   half the leader's games     13 winners first, 21 top three, 30 top five, mean odds 8.0%
//   this                        14                22            30                      8.8%
//   75% of it before 2023-24    14                22            30                      9.5%, Morant left out
//   85% in every season         11                19            25, 8 winners left out
//
// A cutoff that leaves a real winner out can't be right, so this stops short of
// 70%. Shrinking a short season's gain toward zero, and games as a second
// input, put the winner first about as often (14 or 15) and did no better on
// the top five. VA is measured against an
// average player, so expected VA is zero or negative for most role players and
// a bare ratio is meaningless; the floor c fixes that, and is chosen by
// leave-one-season-out from FLOOR_GRID. Tested the same way, on the projection
// alone, the ratio beat the total and per-game deltas, a fitted blend of the
// two, and either delta with the player's expected level beside it.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lgaForSeason, valueAdd } from "../app/scoring.js";
import { defVAInfo } from "../app/lib/defense-math.js";
import { AWARD_MIN_GAMES, TIME_HISTORY, leagueContext, mipBar, nextSeason, poolTeams, projectPlayer, scheduleLength, selectionOdds } from "../app/lib/projection-model.js";
import { ALL_STAR_LEAD_DAYS, AWARD_RULE_SINCE, MIP_WINNERS, MVP_WINNERS } from "../app/lib/awards.js";
import { gamesWithBoxes, playerTotals, teamRecords } from "../app/lib/season-to-date.js";
import { normalizeName } from "../app/lib/format.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "app", "data");
const GAMES = path.join(ROOT, "public", "regular-season-games");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));

const SEASONS = fs.readdirSync(DATA).map((f) => f.match(/^regular-season-(\d{4}-\d{2})\.json$/)?.[1]).filter(Boolean).sort();
const PROJ = read(`projection-${nextSeason(SEASONS.at(-1))}.json`);
const OUT = path.join(DATA, "awards.json");
const VOTES = read("award-voting.json").seasons;
const DEFS = read("def-ratings.json");
const ODDS_OUT = path.join(DATA, "award-odds.json");

const WINNERS = MIP_WINNERS;
const FLOOR_GRID = [2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50];
const RIDGE = 0.01;
const MIP_MIN_SHARE = 2 / 3; // of the leader's games, before the 65-game rule
const TOP = 25;     // rows kept per season
const MVP_FIELD = 30;   // the model's candidates, before anyone else who drew a vote
const MVP_SHOWN = 10;   // rows on the board

// --- Load ----------------------------------------------------------------------
const rowsBy = {}, ctxBy = {};
for (const s of SEASONS) {
  rowsBy[s] = read(`regular-season-${s}.json`).players.filter((r) => r.g > 0 && r.mp > 0);
  ctxBy[s] = leagueContext(rowsBy[s]);
}
const careers = new Map(); // slug -> [{ season, row, ctx }], oldest first
for (const s of SEASONS) for (const row of rowsBy[s]) {
  if (!row.slug) continue;
  if (!careers.has(row.slug)) careers.set(row.slug, []);
  careers.get(row.slug).push({ season: s, row, ctx: ctxBy[s] });
}
const missedBefore = (car, i) => SEASONS.indexOf(car[i].season) - SEASONS.indexOf(car[i - 1].season) - 1;
const MULTI_TEAM = /^(TOT|\dTM)$/;

// The Look Ahead's per-game line: MIN PTS REB AST STL BLK TOV FG% 3P% FT%.
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const line = (r) => {
  const g = r.g || 1;
  return [r.mp / g, r.pts / g, (r.drb + r.orb) / g, r.ast / g, r.stl / g, r.blk / g, r.tov / g,
    r.fga > 0 ? (100 * r.fgm) / r.fga : NaN, r.tpa > 0 ? (100 * r.tpm) / r.tpa : NaN, r.fta > 0 ? (100 * r.ftm) / r.fta : NaN].map(r1);
};

// Each player's best season by VA/G among their seasons before `before` (all of
// them when null), counting only those with at least a quarter the games of that
// season's leader. Null when none count.
const leaderG = Object.fromEntries(SEASONS.map((s) => [s, Math.max(...rowsBy[s].map((r) => r.g))]));
function bestSeason(car, before = null) {
  let best = null;
  for (const { season, row } of car) {
    if (before && season >= before) break;
    if (row.g < leaderG[season] / 4) continue;
    const pg = valueAdd(row, lgaForSeason(season)) / row.g;
    if (!best || pg > best.pg) best = { season, team: row.team, g: row.g, pg, line: line(row) };
  }
  return best;
}

// A player's share of an award's vote that season (0 for none), from the bake.
const voteShare = (season, award) => new Map((VOTES[season]?.voting?.[award] || []).map((v) => [v.slug, v.share ?? 0]));
const ruled = (season) => season >= AWARD_RULE_SINCE;
// Who could win an award under the 65-game rule: anyone with the games, and
// anyone under them that voters backed for an award the rule covers (MVP, MIP,
// DPOY, All-NBA), since only players ruled eligible can be voted for. The count
// here can fall short of the league's: appeals were upheld for Luka Doncic and
// Cade Cunningham, and Victor Wembanyama won DPOY, all on 64 in 2025-26.
const backed = Object.fromEntries(SEASONS.filter(ruled).map((s) => [s, new Set([
  ...["mvp", "mip", "dpoy"].flatMap((a) => [...voteShare(s, a).keys()]),
  ...Object.values(VOTES[s]?.allNba || {}).flat(),
])]));
const eligibleFor = (season) => (r) => !ruled(season) || r.g >= AWARD_MIN_GAMES || backed[season].has(r.slug);

// --- Every season, projected the summer before ---------------------------------
const bySeason = {};
for (const season of SEASONS.slice(1)) {
  const prev = SEASONS[SEASONS.indexOf(season) - 1];
  const rows = [];
  for (const [slug, car] of careers) {
    const i = car.findIndex((c) => c.season === season);
    if (i < 1) continue;
    const proj = projectPlayer(car.slice(Math.max(0, i - TIME_HISTORY), i), i, PROJ.params, ctxBy[prev], missedBefore(car, i));
    rows.push({ slug, car, i, proj, team: MULTI_TEAM.test(car[i].row.team) ? null : car[i].row.team });
  }
  const pooled = poolTeams(rows.map((r) => ({ team: r.team, row: r.proj.row })), PROJ.params.pool);
  const lgaS = lgaForSeason(season), lgaP = lgaForSeason(prev);
  const out = rows.map((r, k) => {
    const a = r.car[r.i].row, q = pooled[k], last = r.car[r.i - 1];
    const actual = valueAdd(a, lgaS), proj = valueAdd(q, lgaP);
    return {
      season, slug: r.slug, name: a.name, team: a.team, exp: r.i + 1,
      g: a.g, projG: q.g, actual, proj,
      e: q.g ? proj / q.g : 0, a: actual / a.g,
      last: { season: last.season, team: last.row.team, g: last.row.g, va: valueAdd(last.row, lgaForSeason(last.season)), line: line(last.row) },
      best: bestSeason(r.car, season),
      eLine: line(q), aLine: line(a),
    };
  });
  const maxG = Math.max(...out.map((r) => r.g)), eligible = eligibleFor(season);
  for (const r of out) {
    r.qualified = ruled(season) ? eligible(r) : r.g >= maxG * MIP_MIN_SHARE;
    r.eligible = r.qualified && r.actual > 0;
  }
  bySeason[season] = out;
}

// --- The MIP model ---------------------------------------------------------------
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const logRatio = (c) => (r) => Math.log(Math.max(0.05, r.a + c) / Math.max(0.05, mipBar(r.e, r.best?.pg) + c));
const fields = Object.entries(WINNERS).map(([season, slug]) => {
  const pool = bySeason[season].filter((r) => r.eligible || r.slug === slug);
  const win = pool.findIndex((r) => r.slug === slug);
  if (win < 0) throw new Error(`MIP ${season} (${slug}) is not in the data`);
  return { season, pool, win };
});

// One coefficient on one feature: Newton's method with a small ridge and a
// step-halving line search.
function fitBeta(F, x) {
  const X = F.map((f) => f.pool.map(x));
  const ll = (b) => sum(F.map((f, n) => {
    const u = X[n].map((v) => v * b), m = Math.max(...u);
    return u[f.win] - m - Math.log(sum(u.map((v) => Math.exp(v - m))));
  })) - RIDGE * b * b;
  let b = 0, cur = ll(b);
  for (let it = 0; it < 100; it++) {
    let g = -2 * RIDGE * b, h = -2 * RIDGE;
    F.forEach((f, n) => {
      const u = X[n].map((v) => v * b), m = Math.max(...u), w = u.map((v) => Math.exp(v - m)), z = sum(w);
      const mu = sum(X[n].map((v, i) => (w[i] / z) * v));
      g += X[n][f.win] - mu;
      h -= sum(X[n].map((v, i) => (w[i] / z) * (v - mu) ** 2));
    });
    const step = g / h;
    let t = 1, nb, nl;
    do { nb = b - t * step; nl = ll(nb); t /= 2; } while (nl < cur && t > 1e-6);
    const done = Math.abs(nl - cur) < 1e-12;
    b = nb; cur = nl;
    if (done) break;
  }
  return b;
}

// Leave one season out: the rank and probability the model gives the winner.
function loso(x) {
  const ranks = [];
  let ll = 0;
  for (const f of fields) {
    const b = fitBeta(fields.filter((o) => o !== f), x);
    const u = f.pool.map((r) => b * x(r)), m = Math.max(...u);
    ll += u[f.win] - m - Math.log(sum(u.map((v) => Math.exp(v - m))));
    ranks.push(1 + u.filter((v) => v > u[f.win]).length);
  }
  return { ranks, meanP: Math.exp(ll / fields.length) };
}

let best = null;
for (const c of FLOOR_GRID) {
  const res = loso(logRatio(c));
  if (!best || res.meanP > best.res.meanP) best = { c, res };
}
const FLOOR = best.c, ratioOf = logRatio(FLOOR);
const BETA = fitBeta(fields, ratioOf);
const ranks = [...best.res.ranks].sort((a, b) => a - b);
const backtest = {
  seasons: ranks.length,
  top1: ranks.filter((r) => r === 1).length,
  top5: ranks.filter((r) => r <= 5).length,
  top10: ranks.filter((r) => r <= 10).length,
  medianRank: ranks[ranks.length >> 1],
};

// --- Rank every season -----------------------------------------------------------
for (const rows of Object.values(bySeason)) {
  for (const r of rows) { r.lr = ratioOf(r); r.over = r.actual - r.proj; }
  const Q = rows.filter((r) => r.eligible), m = Math.max(...Q.map((r) => BETA * r.lr));
  const z = sum(Q.map((r) => Math.exp(BETA * r.lr - m)));
  for (const r of rows) r.mip = r.eligible ? Math.exp(BETA * r.lr - m) / z : null;
}

// Rows are arrays, keyed by FIELDS, so the payload stays small.
const FIELDS = ["name", "team", "season", "slug", "exp", "g", "projG", "actual", "proj", "actualPg", "projPg",
  "ratio", "mip", "eLine", "aLine", "lastSeason", "lastTeam", "lastG", "lastVa", "lastLine", "vote",
  "bestSeason", "bestTeam", "bestG", "bestPg", "bestLine"];
const rnd = (x, d) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
const rows = [], idx = new Map();
const ref = (r) => {
  const k = `${r.slug}|${r.season}`;
  if (!idx.has(k)) {
    idx.set(k, rows.length);
    rows.push([r.name, r.team, r.season, r.slug, r.exp, r.g, Math.round(r.projG), Math.round(r.actual), Math.round(r.proj),
      rnd(r.a, 2), rnd(r.e, 2), rnd(Math.exp(r.lr), 3), rnd(r.mip, 4), r.eLine, r.aLine,
      r.last.season, r.last.team, r.last.g, Math.round(r.last.va), r.last.line, rnd(voteShare(r.season, "mip").get(r.slug) || 0, 3),
      r.best?.season ?? null, r.best?.team ?? null, r.best?.g ?? null, rnd(r.best?.pg, 2), r.best?.line ?? null]);
  }
  return idx.get(k);
};

const seasons = {};
for (const [season, rs] of Object.entries(bySeason)) {
  const S = { players: rs.length, qualified: rs.filter((r) => r.qualified).length, eligible: rs.filter((r) => r.eligible).length, winner: null };
  const L = rs.filter((r) => r.eligible).sort((a, b) => b.lr - a.lr || b.over - a.over);
  S.mip = L.slice(0, TOP).map((r, i) => [ref(r), i + 1]);
  const w = WINNERS[season];
  if (w) {
    const i = L.findIndex((r) => r.slug === w);
    S.winner = { slug: w, name: rs.find((r) => r.slug === w).name, mip: i >= 0 ? i + 1 : null };
    // The winner is always listed, below the cut if need be.
    if (i >= TOP) S.mip.push([ref(L[i]), i + 1]);
  }
  seasons[season] = S;
}

// The bar's other half for the season the Look Ahead projects: each projected
// player's best season so far, slug -> [season, VA/G].
const careerBest = {};
for (const { slug } of PROJ.players) {
  const b = careers.has(slug) ? bestSeason(careers.get(slug)) : null;
  if (b) careerBest[slug] = [b.season, rnd(b.pg, 2)];
}

const mip = {
  model: { floor: FLOOR, beta: rnd(BETA, 4), ruleSince: AWARD_RULE_SINCE, minGames: AWARD_MIN_GAMES, minShare: rnd(MIP_MIN_SHARE, 3), floorGrid: FLOOR_GRID, backtest },
  fields: FIELDS, rows, seasons,
};

// --- Season VA+ for every player ---------------------------------------------------
// VA plus the D-rating term, per 82 games so the lockout years read the same.
const plusBy = {};
for (const season of SEASONS) {
  const lga = lgaForSeason(season), f = 82 / scheduleLength(season);
  plusBy[season] = rowsBy[season].filter((r) => r.slug).map((r) => {
    const vp = valueAdd(r, lga) + (defVAInfo(r, r.mp, lga, DEFS, season, "rs")?.dva ?? 0);
    return { slug: r.slug, name: r.name, team: r.team, g: r.g, vp, x: (vp * f) / 100, line: line(r) };
  }).sort((a, b) => b.x - a.x);
}

// --- MVP ------------------------------------------------------------------------
const mvpBy = {};
for (const season of SEASONS) {
  const voted = voteShare(season, "mvp");
  const el = plusBy[season].filter(eligibleFor(season));
  const field = el.slice(0, MVP_FIELD);
  mvpBy[season] = [...field, ...el.slice(MVP_FIELD).filter((r) => voted.has(r.slug))];
}
const mvpFields = Object.entries(MVP_WINNERS).filter(([s]) => mvpBy[s]).map(([season, slug]) => {
  const pool = mvpBy[season], win = pool.findIndex((r) => r.slug === slug);
  if (win < 0) throw new Error(`MVP ${season} (${slug}) is outside the field`);
  return { season, pool, win };
});
const mvpX = (r) => r.x;
const mvpLoso = (() => {
  const rk = [];
  let ll = 0;
  for (const f of mvpFields) {
    const b = fitBeta(mvpFields.filter((o) => o !== f), mvpX);
    const u = f.pool.map((r) => b * r.x), m = Math.max(...u);
    ll += u[f.win] - m - Math.log(sum(u.map((v) => Math.exp(v - m))));
    rk.push(1 + u.filter((v) => v > u[f.win]).length);
  }
  rk.sort((a, b) => a - b);
  return { seasons: rk.length, top1: rk.filter((r) => r === 1).length, top3: rk.filter((r) => r <= 3).length,
    top5: rk.filter((r) => r <= 5).length, medianRank: rk[rk.length >> 1], meanWinnerP: rnd(Math.exp(ll / rk.length), 3) };
})();
const MVP_BETA = fitBeta(mvpFields, mvpX);
const PICK_FIELDS = ["name", "team", "slug", "g", "vaPlus", "vaPlusPg", "p", "vote", "pick", "line"];
const pickRow = (r, p, vote, pick) => [r.name, r.team, r.slug, r.g, Math.round(r.vp), rnd(r.vp / r.g, 2), rnd(p, 4), vote == null ? null : rnd(vote, 3), pick, r.line];
const mvpSeasons = {}, mvpRanked = {};
for (const [season, pool] of Object.entries(mvpBy)) {
  const m = Math.max(...pool.map((r) => MVP_BETA * r.x)), z = sum(pool.map((r) => Math.exp(MVP_BETA * r.x - m)));
  const votes = voteShare(season, "mvp"), w = MVP_WINNERS[season];
  const ranked = pool.map((r) => ({ r, p: Math.exp(MVP_BETA * r.x - m) / z })).sort((a, b) => b.p - a.p);
  const won = ranked.findIndex((e) => e.r.slug === w);
  const shown = won < MVP_SHOWN ? ranked.slice(0, MVP_SHOWN) : [...ranked.slice(0, MVP_SHOWN - 1), ranked[won]];
  mvpRanked[season] = ranked;
  mvpSeasons[season] = {
    winner: w ? { slug: w, name: pool.find((r) => r.slug === w).name, rank: won + 1 } : null,
    field: ranked.length,
    rows: shown.map(({ r, p }) => pickRow(r, p, votes.get(r.slug) || 0, r.slug === w ? "MVP" : null)),
    ranks: shown.map((e) => ranked.indexOf(e) + 1),
  };
}
const mvp = { model: { beta: rnd(MVP_BETA, 4), field: MVP_FIELD, shown: MVP_SHOWN, ruleSince: AWARD_RULE_SINCE, minGames: AWARD_MIN_GAMES, backtest: mvpLoso }, fields: PICK_FIELDS, seasons: mvpSeasons };

// --- ROY ----------------------------------------------------------------------------
const roySeen = new Set(), royBy = {};
for (const season of SEASONS) {
  const rookies = plusBy[season].filter((r) => !roySeen.has(r.slug));
  for (const r of plusBy[season]) roySeen.add(r.slug);
  const half = Math.max(...plusBy[season].map((r) => r.g)) / 2;
  if (season !== SEASONS[0]) royBy[season] = rookies.map((r) => ({ ...r, mpg: (r.line[0] / 10) * Math.min(1, r.g / half) }));
}
const royX = (r) => [r.x, r.mpg];
// Several slopes by Newton's method on the conditional log-likelihood, each
// season's target spread over its co-winners.
function fitMulti(F, x) {
  const k = x(F[0].pool[0]).length;
  const X = F.map((f) => f.pool.map(x));
  const ll = (b) => sum(F.map((f, n) => {
    const u = X[n].map((v) => sum(v.map((c, j) => c * b[j]))), m = Math.max(...u), lz = m + Math.log(sum(u.map((v) => Math.exp(v - m))));
    return sum(u.map((v, i) => f.t[i] * (v - lz)));
  })) - RIDGE * sum(b.map((v) => v * v));
  let b = Array(k).fill(0), cur = ll(b);
  for (let it = 0; it < 100; it++) {
    const g = b.map((v) => -2 * RIDGE * v), H = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? -2 * RIDGE : 0)));
    F.forEach((f, n) => {
      const u = X[n].map((v) => sum(v.map((c, j) => c * b[j]))), m = Math.max(...u), w = u.map((v) => Math.exp(v - m)), z = sum(w);
      const mu = Array.from({ length: k }, (_, j) => sum(X[n].map((v, i) => (w[i] / z) * v[j])));
      for (let j = 0; j < k; j++) {
        g[j] += sum(X[n].map((v, i) => f.t[i] * v[j])) - mu[j];
        for (let l = 0; l < k; l++) H[j][l] -= sum(X[n].map((v, i) => (w[i] / z) * (v[j] - mu[j]) * (v[l] - mu[l])));
      }
    });
    const A = H.map((r, i) => [...r, g[i]]);
    for (let i = 0; i < k; i++) for (let r = 0; r < k; r++) if (r !== i) { const q = A[r][i] / A[i][i]; for (let c = i; c <= k; c++) A[r][c] -= q * A[i][c]; }
    const step = A.map((r, i) => r[k] / r[i]);
    let t = 1, nb, nl;
    do { nb = b.map((v, j) => v - t * step[j]); nl = ll(nb); t /= 2; } while (nl < cur && t > 1e-6);
    const done = Math.abs(nl - cur) < 1e-12;
    b = nb; cur = nl;
    if (done) break;
  }
  return b;
}
const royWinners = (season) => {
  const v = VOTES[season]?.voting?.roy || [];
  const top = Math.max(0, ...v.map((e) => e.share ?? 0));
  return top > 0 ? new Set(v.filter((e) => (e.share ?? 0) === top).map((e) => e.slug)) : new Set();
};
const royFields = Object.entries(royBy).map(([season, pool]) => {
  const w = royWinners(season);
  const t = pool.map((r) => (w.has(r.slug) ? 1 / w.size : 0));
  return { season, pool, t, w };
}).filter((f) => f.w.size && sum(f.t) > 0.99);
const royLoso = (() => {
  const rk = [];
  let ll = 0;
  for (const f of royFields) {
    const b = fitMulti(royFields.filter((o) => o !== f), royX);
    const u = f.pool.map((r) => sum(royX(r).map((c, j) => c * b[j]))), m = Math.max(...u), lz = m + Math.log(sum(u.map((v) => Math.exp(v - m))));
    const wi = f.t.findIndex((t) => t > 0);
    ll += u[wi] - lz;
    rk.push(1 + u.filter((v) => v > u[wi]).length);
  }
  rk.sort((a, b) => a - b);
  return { seasons: rk.length, top1: rk.filter((r) => r === 1).length, top3: rk.filter((r) => r <= 3).length,
    top5: rk.filter((r) => r <= 5).length, medianRank: rk[rk.length >> 1], meanWinnerP: rnd(Math.exp(ll / rk.length), 3) };
})();
const ROY_BETA = fitMulti(royFields, royX);
const ROY_SHOWN = 30;
const roySeasons = {};
for (const [season, pool] of Object.entries(royBy)) {
  const u = pool.map((r) => sum(royX(r).map((c, j) => c * ROY_BETA[j]))), m = Math.max(...u), z = sum(u.map((v) => Math.exp(v - m)));
  const votes = voteShare(season, "roy"), w = royWinners(season);
  const ranked = pool.map((r, i) => ({ r, p: Math.exp(u[i] - m) / z })).sort((a, b) => b.p - a.p);
  const shown = ranked.filter((e, i) => i < ROY_SHOWN || w.has(e.r.slug));
  const names = [...w].map((s) => pool.find((r) => r.slug === s)?.name).filter(Boolean);
  roySeasons[season] = {
    rookies: pool.length,
    winner: names.length ? { slugs: [...w], name: names.join(" & "), rank: Math.min(...[...w].map((s) => ranked.findIndex((e) => e.r.slug === s) + 1)) } : null,
    rows: shown.map(({ r, p }) => pickRow(r, p, votes.get(r.slug) || 0, w.has(r.slug) ? "ROY" : null)),
    ranks: shown.map((e) => ranked.indexOf(e) + 1),
  };
}
const roy = { model: { beta: ROY_BETA.map((b) => rnd(b, 4)), inputs: ["VA+ per 82 games / 100", "minutes per game / 10, scaled by games under half the leader's"], backtest: royLoso }, fields: PICK_FIELDS, seasons: roySeasons };

// --- All-NBA and All-Star -------------------------------------------------------------
const SEL_POOL = 80, SEL_SHOWN = 30;
// One slope by Newton's method, each season's intercept recalibrated as it goes.
function fitSel(F) {
  let b = 0;
  for (let it = 0; it < 60; it++) {
    let g = -2 * RIDGE * b, h = -2 * RIDGE;
    for (const f of F) {
      const ps = selProb(f.pool, f.K, b);
      f.pool.forEach((r, i) => { const p = ps[i]; g += (r.y - p) * r.x; h -= p * (1 - p) * r.x * r.x; });
    }
    const st = g / h;
    b -= st;
    if (Math.abs(st) < 1e-9) break;
  }
  return b;
}
const selProb = (pool, K, b) => selectionOdds(pool.map((r) => r.x), K, b);

// The All-Star game's date, from the schedule: the Sunday inside the longest
// midseason gap between games (the break starts after a Thursday).
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
function allStarDate(games, year) {
  const dates = [...new Set(games.map((g) => g.date))].filter((d) => d >= `${year}-01-20` && d <= `${year}-03-20`).sort();
  let gap = 0, last = null;
  for (let i = 1; i < dates.length; i++) {
    const days = (Date.parse(dates[i]) - Date.parse(dates[i - 1])) / DAY;
    if (days > gap) { gap = days; last = dates[i - 1]; }
  }
  return gap >= 4 ? addDays(last, (7 - new Date(last).getUTCDay()) % 7) : null;
}

// Each player's season up to the All-Star picks: { through, rows }, where a
// row is plusBy's with `x` as VA+ per team game and `picks` the games, VA+ per
// game and line it came from. `stages` holds slug -> x with only part of those
// games played, one map for each of STAR_STAGES. Without box scores, the whole
// season per scheduled game (`through` null).
const STAR_STAGES = [0.2, 0.4, 0.6, 0.8];
function allStarField(season) {
  const dir = path.join(GAMES, season), year = Number(season.slice(0, 4)) + 1;
  const index = fs.existsSync(path.join(dir, "index.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) : null;
  const date = index?.complete ? allStarDate(index.games, year) : null;
  if (!date) return { through: null, rows: plusBy[season].map((r) => ({ ...r, x: r.vp / scheduleLength(season) })) };
  const through = addDays(date, -ALL_STAR_LEAD_DAYS);
  const months = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  const games = gamesWithBoxes(index, months), records = teamRecords(games, through), lga = lgaForSeason(season);
  // Box scores carry names only; a name two players share is left out.
  const byName = new Map(), full = new Map(rowsBy[season].map((r) => [r.slug, r]));
  for (const r of plusBy[season]) { const k = normalizeName(r.name); byName.set(k, byName.has(k) ? null : r); }
  const at = (night, rec) => playerTotals(games, night).flatMap((t) => {
    const r = byName.get(normalizeName(t.name));
    if (!r) return [];
    const s = full.get(r.slug), dpm = (r.vp - valueAdd(s, lga)) / s.mp;
    const vp = valueAdd(t, lga) + dpm * t.mp;
    return [{ ...r, x: vp / Math.max(rec[t.team]?.g || 0, t.g), picks: [t.g, rnd(vp / t.g, 2), line(t)] }];
  });
  // The first night the median team had played each share of its games.
  const median = (rec) => Object.values(rec).map((r) => r.g).sort((a, b) => a - b)[Object.keys(rec).length >> 1] || 0;
  const nights = [...new Set(games.map((g) => g.date))].filter((d) => d <= through).sort(), all = median(records);
  const counts = nights.map((d) => [d, teamRecords(games, d)]);
  const stages = STAR_STAGES.map((share) => {
    const [night, rec] = counts.find(([, c]) => median(c) >= share * all);
    return new Map(at(night, rec).map((r) => [r.slug, r.x]));
  });
  return { through, stages, rows: at(through, records).sort((a, b) => b.x - a.x) };
}

function selectionBoard(kind) {
  const seasonsOut = {}, train = [];
  for (const season of SEASONS) {
    const e = VOTES[season];
    if (!e) continue;
    let picks, K, partial = false, through = null, stages = null, all = plusBy[season];
    if (kind === "allnba") {
      picks = new Map(Object.entries(e.allNba || {}).flatMap(([team, slugs]) => slugs.map((s) => [s, team])));
      K = picks.size || 15;
    } else {
      if (!e.allStar) continue; // no game (1998-99)
      picks = new Map(e.allStar.map((s) => [s, "AS"]));
      partial = !!e.allStarPartial;
      K = partial ? 24 : picks.size;
      ({ through, stages, rows: all } = allStarField(season));
      const missing = [...picks.keys()].filter((s) => !all.some((r) => r.slug === s));
      if (through && missing.length) throw new Error(`All-Stars ${season}: no games before the picks for ${missing.join(", ")}`);
    }
    const el = all.filter(kind === "allnba" ? eligibleFor(season) : () => true);
    const pool = [...el.slice(0, SEL_POOL), ...all.filter((r) => picks.has(r.slug) && !el.slice(0, SEL_POOL).includes(r))]
      .map((r) => ({ ...r, y: picks.has(r.slug) ? 1 : 0 }));
    seasonsOut[season] = { pool, K, picks, partial, through };
    if (!partial && picks.size && (kind === "allnba" || through)) train.push({ season, pool, K, stages, all, picks });
  }
  // Held out a season at a time: how many of the K likeliest were picked.
  const heldOut = (F) => sum(F.map((f) => {
    const p = selProb(f.pool, f.K, fitSel(F.filter((o) => o !== f)));
    return f.pool.map((r, i) => [p[i], r.y]).sort((a, c) => c[0] - a[0]).slice(0, f.K).filter(([, y]) => y).length;
  }));
  const hits = heldOut(train), places = sum(train.map((f) => f.K));
  const b = fitSel(train);
  // All-Star, partway to the picks: the same fit on what had been played by
  // then, for the season under way. A pick who hadn't played yet reads zero.
  const stages = kind !== "allstar" ? null : [...STAR_STAGES.map((share, k) => {
    const F = train.map((f) => {
      const rows = f.all.map((r) => ({ x: f.stages[k].get(r.slug) ?? 0, y: f.picks.has(r.slug) ? 1 : 0 })).sort((p, q) => q.x - p.x);
      return { K: f.K, pool: rows.filter((r, i) => i < SEL_POOL || r.y) };
    });
    return { share, beta: rnd(fitSel(F), 4), hits: heldOut(F) };
  }), { share: 1, beta: rnd(b, 4), hits }];
  const out = {};
  for (const [season, S] of Object.entries(seasonsOut)) {
    const p = selProb(S.pool, S.K, b);
    const ranked = S.pool.map((r, i) => ({ r, p: p[i] })).sort((x, y) => y.p - x.p);
    const shown = ranked.filter((e, i) => i < SEL_SHOWN || S.picks.has(e.r.slug));
    out[season] = {
      places: S.K, partial: S.partial,
      ...(kind === "allstar" ? { through: S.through } : {}),
      rows: shown.map((e) => [...pickRow(e.r, e.p, null, S.picks.get(e.r.slug) || null), ...(kind === "allstar" ? [e.r.picks || null] : [])]),
      ranks: shown.map((e) => ranked.indexOf(e) + 1),
    };
  }
  return { model: { beta: rnd(b, 4), ...(stages ? { stages } : {}), pool: SEL_POOL, ruleSince: AWARD_RULE_SINCE, minGames: AWARD_MIN_GAMES,
    backtest: { seasons: train.length, hits, places, rate: rnd(hits / places, 3) } }, fields: kind === "allstar" ? [...PICK_FIELDS, "picks"] : PICK_FIELDS, seasons: out };
}
const allnba = selectionBoard("allnba");
const allstar = selectionBoard("allstar");

// --- Card odds --------------------------------------------------------------------
// season -> slug -> [MVP %, MVP rank, MIP %, MIP rank, All-NBA %, rank,
// All-Star %, rank, ROY %, rank]: the boards' own rounded odds, as percentages, so a card
// and its board always show the same number. A rank is only given where the
// Awards board lists the player, so the card's Go → always lands on a row;
// players under 0.5% and off every board are left out to keep it small.
const odds = {};
const put = (season, slug, k, v) => { ((odds[season] ||= {})[slug] ||= Array(10).fill(null))[k] = v; };
const pctOf = (p) => rnd(rnd(p, 4) * 100, 2);
const P = PICK_FIELDS.indexOf("p"), SLUG = PICK_FIELDS.indexOf("slug");
// MVP odds go to everyone the model scored; only the board's rows get a rank.
for (const [season, ranked] of Object.entries(mvpRanked)) {
  for (const { r, p } of ranked) put(season, r.slug, 0, pctOf(p));
  mvpSeasons[season].rows.forEach((r, i) => put(season, r[SLUG], 1, mvpSeasons[season].ranks[i]));
}
for (const [season, rs] of Object.entries(bySeason)) {
  const listed = new Map(seasons[season].mip.map(([i, rank]) => [rows[i][FIELDS.indexOf("slug")], rank]));
  for (const r of rs) if (r.mip != null && (r.mip >= 0.005 || listed.has(r.slug))) {
    put(season, r.slug, 2, pctOf(r.mip));
    if (listed.has(r.slug)) put(season, r.slug, 3, listed.get(r.slug));
  }
}
for (const [k, board] of [[4, allnba], [6, allstar], [8, roy]]) {
  for (const [season, S] of Object.entries(board.seasons)) S.rows.forEach((r, i) => { put(season, r[SLUG], k, pctOf(r[P])); put(season, r[SLUG], k + 1, S.ranks[i]); });
}

const bakedAt = new Date().toISOString().slice(0, 10);
fs.writeFileSync(OUT, JSON.stringify({ bakedAt, mvp, mip, roy, allnba, allstar, careerBest }));
fs.writeFileSync(ODDS_OUT, JSON.stringify({ bakedAt, odds }));
console.log(`${OUT}: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB · ${ODDS_OUT}: ${(fs.statSync(ODDS_OUT).size / 1024).toFixed(0)} KB`);
console.log("MIP", { floor: FLOOR, beta: rnd(BETA, 3), ...backtest });
console.log("MVP", { beta: rnd(MVP_BETA, 3), ...mvpLoso });
console.log("ROY", { beta: roy.model.beta, ...royLoso });
console.log("All-NBA", allnba.model.backtest, "All-Star", allstar.model.backtest);
