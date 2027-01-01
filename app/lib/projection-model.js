// The 2026-27 Look Ahead: one player's next season projected from the last
// three, and the awards simulated from those projections.
//
// Pure — no React, no fs — so scripts/fit-projection-model.mjs fits and
// backtests the very functions the page runs, and tests can call them directly.
//
// --- The projection ----------------------------------------------------------
// A box-score line is projected in pieces that each behave like a time series
// of their own, and the line is rebuilt from them:
//
//   per-minute rates   2PA, 3PA, FTA, AST, STL, BLK, TOV, DRB, ORB
//   shooting           2P%, 3P%, FT%
//   playing time       minutes per game, and availability (games / schedule)
//
// Points are not projected directly — they fall out of the attempts and the
// percentages, so a projected line can never score more than its shots allow.
//
// Each piece gets the same three-step estimator (Marcel's, with its constants
// fit rather than assumed):
//
//   1  weighted history   the last three seasons, each worth `w` times the one
//                         after it, and weighted by its sample (minutes for a
//                         rate, attempts for a percentage, games for minutes)
//   2  shrinkage          K phantom units of the player's position at the
//                         league's level, so a small sample regresses hard and
//                         a big one barely at all
//   3  aging              the change players at the same career stage made
//                         from one season to the next, fit by the delta method
//
// Playing time is the exception — see below: minutes and games are a
// regression on their own history, with an intercept per career stage.
//
// Rates are measured as an INDEX — a player's rate over the league's that
// season — and percentages as a difference from the league's, so a 3PA rate
// from 2014 and one from 2025 are on the same footing and the league's own
// drift doesn't masquerade as a player's development. A projection is turned
// back into a box score against the league's most recent season.
//
// Career stage is EXPERIENCE (seasons played so far in the data), not age:
// the baked seasons carry no birth dates. It does most of what age does — the
// rookie-to-sophomore leap and the late-career slide both show plainly — but
// it can't tell a 19-year-old rookie from a 23-year-old one.

import { lgaForSeason, valueAdd } from "../scoring";

export const RATE_KEYS = ["fg2a", "tpa", "fta", "ast", "stl", "blk", "tov", "drb", "orb"];
export const PCT_KEYS = [
  { key: "fg2", made: "fg2m", att: "fg2a" },
  { key: "tp", made: "tpm", att: "tpa" },
  { key: "ft", made: "ftm", att: "fta" },
];
export const HISTORY_SEASONS = 3;
// Playing time looks further back: one bad year shouldn't erase four good ones.
export const TIME_HISTORY = 5;

// A LOST season: under half the schedule while still playing starter minutes
// when on the floor — an injury, not a benching. (A bench player's 20 games
// at 9 minutes is a role, and stays an ordinary season.)
export const LOST_AVAIL = 0.5, LOST_MPG = 20;
export const isLostSeason = (u) => u.avail < LOST_AVAIL && u.mpg >= LOST_MPG;
export const MAX_EXP = 16;

// Games on each season's schedule. The lockout and bubble years were short,
// so availability is games over THIS, not over 82.
const SHORT_SEASONS = { "1998-99": 50, "2011-12": 66, "2019-20": 72, "2020-21": 72 };
export const scheduleLength = (season) => SHORT_SEASONS[season] || 82;

export const nextSeason = (s) => {
  const y = Number(s.slice(0, 4)) + 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
};

// G / F / C from a Basketball-Reference position ("PG", "SF-PF", "C").
export function posGroup(pos) {
  const p = (pos || "").split("-")[0];
  if (p === "C") return "C";
  if (p === "PF" || p === "SF" || p === "F") return "F";
  return "G";
}

// The derived columns every piece reads from.
export function expand(r) {
  return {
    ...r,
    fg2m: (r.fgm || 0) - (r.tpm || 0),
    fg2a: (r.fga || 0) - (r.tpa || 0),
  };
}

// League context for one season: per-minute rates and percentages, for the
// whole league and for each position group. Minutes-weighted (totals over
// totals), the same convention league-averages.json uses.
export function leagueContext(rows) {
  const sum = (list) => {
    const t = { mp: 0 };
    for (const k of [...RATE_KEYS, "fg2m", "tpm", "ftm"]) t[k] = 0;
    for (const r of list) {
      t.mp += r.mp || 0;
      for (const k of Object.keys(t)) if (k !== "mp") t[k] += r[k] || 0;
    }
    const rate = Object.fromEntries(RATE_KEYS.map((k) => [k, t.mp > 0 ? t[k] / t.mp : 0]));
    const pct = Object.fromEntries(PCT_KEYS.map(({ key, made, att }) => [key, t[att] > 0 ? t[made] / t[att] : 0]));
    return { rate, pct };
  };
  const xs = rows.map(expand).filter((r) => r.mp > 0);
  const league = sum(xs);
  const pos = {};
  for (const g of ["G", "F", "C"]) {
    const s = sum(xs.filter((r) => posGroup(r.pos) === g));
    // Position level as an index on the league's (rates) and a difference
    // from it (percentages) — the units the projection works in.
    pos[g] = {
      rate: Object.fromEntries(RATE_KEYS.map((k) => [k, league.rate[k] > 0 ? s.rate[k] / league.rate[k] : 1])),
      pct: Object.fromEntries(PCT_KEYS.map(({ key }) => [key, s.pct[key] - league.pct[key]])),
    };
  }
  return { ...league, pos };
}

// One player's history in the projection's units. `seasons` is the player's rows,
// oldest first, each { season, row, ctx } with the league context of that
// season. Only seasons with an appearance are listed — a year lost to injury is a
// gap, not a zero.
function unitsOf({ season, row, ctx }) {
  const r = expand(row);
  const mp = r.mp || 0;
  const idx = Object.fromEntries(RATE_KEYS.map((k) =>
    [k, mp > 0 && ctx.rate[k] > 0 ? (r[k] / mp) / ctx.rate[k] : 0]));
  const pct = Object.fromEntries(PCT_KEYS.map(({ key, made, att }) =>
    [key, { made: r[made] || 0, att: r[att] || 0, lg: ctx.pct[key] }]));
  return {
    season, mp, g: r.g || 0, idx, pct,
    // Quality — VA per 36 against that season's league — for the minutes
    // model: coaches keep playing good players however long they've been in
    // the league.
    q36: mp > 0 ? (valueAdd(row, lgaForSeason(season)) / mp) * 36 : 0,
    avail: Math.min(1, (r.g || 0) / scheduleLength(season)),
    mpg: r.g > 0 ? mp / r.g : 0,
    pos: posGroup(r.pos),
  };
}

const ageFactor = (table, exp) => {
  if (!table) return null;
  return table[Math.min(Math.max(exp, 1), MAX_EXP)] ?? null;
};

// The projection. `history` is the player's seasons (oldest first, ≥1),
// `exp` how many seasons the player has played before the one projected,
// `params` the fitted constants (data/projection-model.json `params`),
// `target` the league context the result is rebuilt against, `missed` the
// number of whole seasons sat out just before the one projected.
//
// Returns per-game numbers and the season totals they imply — a row with the
// same keys a baked regular-season row has, so lib/va and scoring.js price it
// exactly as they price a real season.
export function projectPlayer(history, exp, params, target, missed = 0) {
  const recent = recentUnits(history); // newest first
  if (!recent.length) return null;
  const pos = recent[0].pos;
  const out = { exp, missed };
  const gap = missed > 0 ? params.gap : null;

  // Rates — an index on the league's.
  const idx = {};
  for (const k of RATE_KEYS) {
    const { w, K } = params.rate[k];
    let num = 0, den = 0;
    recent.forEach((u, i) => { const wt = w ** i * u.mp; num += wt * u.idx[k]; den += wt; });
    const prior = target.pos[pos]?.rate[k] ?? 1;
    const x = (num + K * prior) / (den + K);
    idx[k] = Math.max(0, x * (ageFactor(params.aging.rate[k], exp) ?? 1) * (gap?.rate[k] ?? 1));
  }

  // Percentages — a difference from the league's.
  const pct = {};
  for (const { key } of PCT_KEYS) {
    const { w, K } = params.pct[key];
    let num = 0, den = 0;
    recent.forEach((u, i) => {
      const p = u.pct[key];
      num += w ** i * (p.made - p.lg * p.att);
      den += w ** i * p.att;
    });
    const prior = target.pos[pos]?.pct[key] ?? 0;
    const d = (num + K * prior) / (den + K) + (ageFactor(params.aging.pct[key], exp) ?? 0) + (gap?.pct[key] ?? 0);
    pct[key] = Math.min(0.99, Math.max(0, target.pct[key] + d));
  }

  // Playing time — a regression, not a shrinkage: next season's minutes and
  // availability on the features below, with an intercept per career stage.
  // Fit by least squares in the fit script. (A shrink-then-age estimator was
  // tried first; for minutes it double-counted regression to the mean and
  // projected every star several minutes and a dozen games short.)
  const tf = timeFeatures(timeUnits(history), missed, exp);
  const e = Math.min(Math.max(exp, 1), MAX_EXP);
  const dot = (b, x) => x.reduce((acc, v, i) => acc + v * b.coef[i], 0) + (b.e[e] ?? 0);
  out.mpg = Math.min(40, Math.max(4, dot(params.time.mpg, tf.mpg)));
  out.avail = Math.min(0.98, Math.max(0.05, dot(params.time.avail, tf.avail)));
  out.lostLast = tf.lostLast;

  out.g = Math.max(1, Math.round(out.avail * 82));
  out.idx = idx;
  out.pct = pct;
  out.row = rebuildRow(out, target, out.g);
  return out;
}

// History rows in the projection's units, newest first — exported for the fit.
export const recentUnits = (history) => history.slice(-HISTORY_SEASONS).map(unitsOf).reverse();
export const timeUnits = (history) => history.slice(-TIME_HISTORY).map(unitsOf).reverse();

// The playing-time regressors, from up to TIME_HISTORY seasons (newest first).
//
// The question they answer is the one a lost season raises: was it a one-off,
// or who this player is? So the HEALTHY history — every season in the window
// that wasn't lost — is measured on its own, and when the last season was
// lost, that history stands in for it:
//
//   availability   last season (or the healthy mean, if it was lost),
//                  the healthy mean, a lost-last flag, the number of earlier
//                  lost seasons (chronic), and minutes per game
//   minutes        last season's (or the healthy mean's) and its square,
//                  the healthy mean, the lost-last flag, and availability
//
// Judged on the ten seasons after 2015-16, held out of the fit: a starter
// back from a near-total lost season after years of health was projected 12
// games short on average by the plain last-seasons regression and is about
// even now, and their minutes 2.7 short and now 0.8 — with the error over all
// players unchanged. History buys less than it seems it should: such
// comebacks average ~52 games against ~46 for the chronically hurt, because a
// quarter of them get hurt again.
//
// A season missed ENTIRELY is a different thing again, and leaves no row to
// read: the history just ends a year early. So it arrives as `missed` and
// enters as its own flag, and scaled by the minutes the player had been
// playing — a starter has more to lose. Real returners from a full lost year
// (Wall, Simmons, Bynum, Yao — and Murray, Porziņģis, Leonard, Durant) came
// back to 47 games at 21.5 minutes on average where their last healthy
// season pointed to 64 at 29; the fit learns that gap rather than assuming it.
// The rates take a fitted "rust" factor for the same year (params.gap).
//
// Minutes also read QUALITY: VA per 36 over the window (minutes-weighted,
// capped at 20), and quality × career stage. (Availability was tried with it
// too and over-projected stars' games, so games don't read it.) Without it the stage intercepts — learned from every
// player — took minutes away from veteran stars the way they do from veteran
// role players: projected from 2010-11 on, top-25 players 8-11 seasons in
// came in 2.1 minutes a night short of what they played, and 12+ seasons in
// 3.2 short. Stars don't lose their minutes to experience; coaches keep
// playing them.
const Q_CAP = 2; // quality, in tens of VA per 36
const ROTATION_MPG = 20;
export function timeFeatures(units, missed = 0, exp = 1) {
  const [last, ...prior] = units;
  const lostLast = isLostSeason(last) ? 1 : 0;
  const healthy = prior.filter((u) => !isLostSeason(u));
  const g = healthy.reduce((s, u) => s + u.g, 0);
  const aH = healthy.length ? healthy.reduce((s, u) => s + u.avail, 0) / healthy.length : last.avail;
  const mH = g > 0 ? healthy.reduce((s, u) => s + u.g * u.mpg, 0) / g : last.mpg;
  const aEff = lostLast ? aH : last.avail, mEff = lostLast ? mH : last.mpg;
  const lostBefore = prior.filter(isLostSeason).length;
  const gone = missed > 0 ? 1 : 0;
  const mpAll = units.reduce((s, u) => s + u.mp, 0);
  // Capped at 20 VA per 36: minutes saturate (nobody plays 40 a night for
  // long), and uncapped, the term pushed the very best — Jokić, Dončić — a
  // minute or more past what that tier has actually played.
  const q = Math.min(Q_CAP, mpAll > 0 ? units.reduce((s, u) => s + u.mp * (u.q36 || 0), 0) / mpAll / 10 : 0);
  const stage = Math.min(Math.max(exp, 1), MAX_EXP) / 10;
  const rotation = Math.max(0, mEff - ROTATION_MPG); // minutes past a rotation role
  return {
    lostLast,
    // gone × minutes past 20: a season away costs a rotation player or a
    // starter less than the straight line through every returner says — the
    // penalty bends flat past a rotation role. The missed-season terms are fit mostly
    // on fringe returners (seven in ten were under 20 minutes), who often never
    // get the role back; a starter's team hands it straight back. Without this
    // bend, starters back from a full lost year were projected ~8 games short
    // of what they played (Leonard, Murray, Durant, Wall among them).
    avail: [aEff, aH, lostLast, lostBefore, mEff / 36, gone, (gone * mEff) / 36, (gone * rotation) / 36],
    // Squared, because minutes regress along a curve: a 36-minute player
    // keeps more of them than a straight line through the bench allows.
    mpg: [mEff, (mEff * mEff) / 36, mH, lostLast, aEff, gone, gone * mEff, q, q * stage, gone * rotation],
  };
}

// Season totals for a projection at `g` games, rebuilt against `target`.
export function rebuildRow(proj, target, g) {
  const mp = proj.mpg * g;
  const r = Object.fromEntries(RATE_KEYS.map((k) => [k, proj.idx[k] * target.rate[k] * mp]));
  const fg2m = r.fg2a * proj.pct.fg2, tpm = r.tpa * proj.pct.tp, ftm = r.fta * proj.pct.ft;
  return {
    g, mp,
    pts: 2 * fg2m + 3 * tpm + ftm,
    ast: r.ast, stl: r.stl, blk: r.blk, tov: r.tov, drb: r.drb, orb: r.orb,
    fgm: fg2m + tpm, fga: r.fg2a + r.tpa, tpm, tpa: r.tpa, ftm, fta: r.fta,
  };
}

// Scales a season row to `g` games at the same per-game line — how a Monte
// Carlo draw changes a player's availability without touching the rates.
export function scaleRow(row, g) {
  const f = row.g > 0 ? g / row.g : 0;
  const out = { g };
  for (const [k, v] of Object.entries(row)) if (k !== "g" && typeof v === "number") out[k] = v * f;
  return out;
}


// --- The awards --------------------------------------------------------------
// MVP voting, modelled as a conditional logit over the season's leading
// players (fit in scripts/fit-projection-model.mjs on every winner since
// 1980-81): a player's score is
//
//   s = a · VA / 100
//
// and P(the player wins) = exp(s) / Σ exp(s') over the field. Season VA, and nothing
// else, because nothing else earned its place: team strength (the top eight
// on the roster, standing in for the record voters weigh), VA per game, games
// played and a best-record flag were each tried, judged leave-one-season-out,
// and none beat VA alone — once a player's VA is known, the team's quality
// tells you no more about the vote. Reported in the fit log.
//
// A conditional logit is the first pick of a Plackett-Luce ranking, so the
// whole ballot can be drawn the same way: add Gumbel noise to every score and
// sort. That is what simulateAwards does, once per simulated season, and what
// gives All-NBA its odds as well (the top fifteen of the drawn ranking —
// positionless, as the ballot has been since 2023-24).
//
// Since 2023-24 a player needs 65 games to be eligible for either; a simulated
// season below that leaves the player off the ballot.

export const TEAM_TOP_N = 8;
export const AWARD_MIN_GAMES = 65;

export const mvpScore = (model, va) => model.a * (va / 100);

// Team strength from a list of player VA totals, per game of an 82-game
// season — the page's team ranking, and the feature the MVP fit tested.
export function teamStrength(vas, schedule = 82) {
  return [...vas].sort((a, b) => b - a).slice(0, TEAM_TOP_N).reduce((s, v) => s + v, 0) / schedule;
}

// Seeded PRNG (mulberry32), so a page load and a test see the same seasons.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gumbel = (u) => -Math.log(-Math.log(Math.min(1 - 1e-12, Math.max(1e-12, u))));

// Which residual tier a projection draws its errors from — by projected
// minutes, because a starter's miss and a bench player's are different sizes.
export const MPG_TIERS = [0, 16, 24, 30];
export const tierOf = (mpg) => {
  let t = 0;
  for (let i = 0; i < MPG_TIERS.length; i++) if (mpg >= MPG_TIERS[i]) t = i;
  return t;
};

// The season, simulated. `players` are { key, g, va, mpg, pool? } — projected
// games, total VA under the awards' baseline, minutes (which pick the tier),
// and optionally the player's own residual pool. `pool[tier]` holds real backtest
// misses as [ΔVA/G, actual games / projected games] pairs: each simulated
// player draws one whole pair, so a bad year's per-game drop and its missed
// games stay as correlated as they really were.
//
// Returns per player: P(MVP), P(All-NBA), P(1st team), mean finish, the
// 10th/90th and 20th/80th percentiles of the simulated VA (of `rangeVa` when a
// player has it), and its histogram.
//
// One more award rides along when its model is passed — the Awards tab's own
// fit (scripts/bake-awards.mjs), drawn the same way as the MVP ballot:
//
//   roy      { beta: [b, c] } — among players flagged `rookie`, a ballot on
//            b·VA/100 + c·(min/10, scaled by games under half a season), the
//            ROY board's two inputs. No games rule: it doesn't apply to ROY.
//
// which adds P(ROY) to each result. (All-Star odds aren't simulated: allStarOdds.)
//
// Once the season is under way (lib/in-season.js) a player can also carry
// `ytd` { g, va, rangeVa } — the games already played, banked as they are —
// with `g` and `va` then the games still to come, `maxG` the most of them the
// schedule leaves, and `shrink` how much of the preseason miss is still ahead.
// Only the rest of the season is drawn; the 65-game rule and the ballot read
// the two together.
// The simulated VA's shape, for the page's histogram: HIST_BINS even bins
// from lo to hi (the 2nd to 98th percentile, so a stray tail can't flatten
// the rest), each holding the share of draws inside it.
const HIST_BINS = 20;
function histogram(sorted, lo, hi) {
  const counts = Array(HIST_BINS).fill(0), w = (hi - lo) / HIST_BINS;
  if (!(w > 0)) return { lo, hi, counts };
  for (const x of sorted) if (x >= lo && x <= hi) counts[Math.min(HIST_BINS - 1, Math.floor((x - lo) / w))]++;
  return { lo, hi, counts: counts.map((c) => c / sorted.length) };
}

export function simulateAwards(players, model, pool, { sims = 2000, seed = 2627, schedule = 82, roy = null } = {}) {
  const rand = rng(seed);
  const n = players.length;
  const tally = players.map(() => ({ mvp: 0, allNba: 0, first: 0, roy: 0, rankSum: 0, ranked: 0, vas: [] }));
  const rookies = roy ? players.map((p, i) => (p.rookie ? i : -1)).filter((i) => i >= 0) : [];
  const vpg = players.map((p) => (p.g > 0 ? p.va / p.g : 0));
  // The range can be reported on another baseline than the ballot's (VA where
  // the ballot reads VA+): `rangeVa`, the same miss drawn on top of it.
  const rpg = players.map((p, i) => (p.rangeVa != null && p.g > 0 ? p.rangeVa / p.g : vpg[i]));
  // A player can bring a pool of its own — a rookie draws from the misses
  // rookie projections have made, which run wider than a veteran's.
  const tierPool = players.map((p) => (p.pool?.length ? p.pool : pool[tierOf(p.mpg ?? 0)] || pool[0] || [[0, 1]]));
  const simVa = new Float64Array(n), simG = new Float64Array(n);
  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < n; i++) {
      const tp = tierPool[i];
      const [dv, gr] = tp[Math.floor(rand() * tp.length)];
      const p = players[i], y = p.ytd, d = dv * (p.shrink ?? 1);
      const g = Math.min(p.maxG ?? schedule, Math.max(0, Math.round(p.g * gr)));
      simG[i] = g + (y?.g || 0);
      simVa[i] = (vpg[i] + d) * g + (y?.va || 0);
      tally[i].vas.push((rpg[i] + d) * g + (y ? y.rangeVa ?? y.va : 0));
    }
    const ballot = [];
    for (let i = 0; i < n; i++) {
      if (simG[i] < AWARD_MIN_GAMES) continue;
      ballot.push([mvpScore(model, simVa[i]) + gumbel(rand()), i]);
    }
    ballot.sort((x, y) => y[0] - x[0]);
    ballot.forEach(([, i], r) => {
      if (r === 0) tally[i].mvp++;
      if (r < 5) tally[i].first++;
      if (r < 15) tally[i].allNba++;
      tally[i].rankSum += r + 1;
      tally[i].ranked++;
    });
    if (rookies.length) {
      let best = -Infinity, win = -1;
      for (const i of rookies) {
        if (simG[i] <= 0) continue;
        const u = roy.beta[0] * (simVa[i] / 100) + roy.beta[1] * ((players[i].mpg ?? 0) / 10) * Math.min(1, simG[i] / (schedule / 2)) + gumbel(rand());
        if (u > best) { best = u; win = i; }
      }
      if (win >= 0) tally[win].roy++;
    }
  }
  return players.map((p, i) => {
    const t = tally[i];
    const v = t.vas.sort((a, b) => a - b);
    const q = (f) => v[Math.min(v.length - 1, Math.floor(f * v.length))];
    return {
      key: p.key,
      mvp: t.mvp / sims,
      allNba: t.allNba / sims,
      first: t.first / sims,
      roy: t.roy / sims,
      meanRank: t.ranked ? t.rankSum / t.ranked : null,
      eligible: t.ranked / sims,
      vaLo: q(0.1), vaHi: q(0.9),
      va20: q(0.2), va80: q(0.8),
      hist: histogram(v, q(0.02), q(0.98)),
    };
  });
}

// The VA/G a player has to beat to have improved: what the summer projection
// expected or their best earlier season, whichever is higher. The projection
// reads three seasons back, so on its own it calls an older star's return to
// form (Stephen Curry, 2026-27) a leap past anything he had done.
export const mipBar = (expected, best) => (best == null ? expected : Math.max(expected, best));

// Most Improved, as the season stands: the Awards tab's MIP model
// (scripts/bake-awards.mjs, a conditional logit on
// b·log((VA/G + c) / (bar + c))) on each player's games so far against their
// bar (mipBar) — no simulation, and nothing from the in-season projection of
// the games still to come.
//
// `players` are { key, g, va, e, best?, rookie?, canQualify? }: games and plain VA so far,
// the preseason VA/G (`e`, null for a player with no preseason line) and the
// VA/G of their best earlier season (`best`, null for none).
// Counted: not a rookie, at least half the games of the league's leader so
// far, still able to reach the awards' games rule (`canQualify`, from
// canReachMinGames; true when not given), and above zero VA. Returns key -> P(MIP): 0 for a candidate who
// doesn't count yet, and no entry for a rookie or a player without `e`.
export function mipOdds(players, { beta, floor }) {
  const maxG = Math.max(0, ...players.map((p) => p.g || 0));
  const out = new Map(), score = [];
  for (const p of players) {
    if (p.rookie || p.e == null) continue;
    out.set(p.key, 0);
    if (!(p.g > 0) || p.g < maxG / 2 || p.canQualify === false || !(p.va > 0)) continue;
    score.push([p.key, beta * Math.log(Math.max(0.05, p.va / p.g + floor) / Math.max(0.05, mipBar(p.e, p.best) + floor))]);
  }
  if (!score.length) return out;
  const m = Math.max(...score.map(([, u]) => u));
  const z = score.reduce((s, [, u]) => s + Math.exp(u - m), 0);
  for (const [k, u] of score) out.set(k, Math.exp(u - m) / z);
  return out;
}

// The odds that add up to `K` places under a logistic of slope `beta` on each
// `xs`. The intercept is found by bisection: the sum only rises with it, and
// Newton's method can stall where every probability is pinned near 0 or 1.
export function selectionOdds(xs, K, beta) {
  if (!xs.length) return [];
  if (xs.length <= K) return xs.map(() => 1);
  const z = xs.map((x) => beta * x), sig = (v) => 1 / (1 + Math.exp(-v));
  let lo = -Math.max(...z) - 50, hi = -Math.min(...z) + 50;
  for (let it = 0; it < 200 && hi - lo > 1e-10; it++) {
    const a = (lo + hi) / 2;
    if (z.reduce((s, v) => s + sig(v + a), -K) > 0) hi = a; else lo = a;
  }
  return z.map((v) => sig(v + (lo + hi) / 2));
}

// How steeply All-Star odds rise with VA+ per team game when this much of the
// way to the picks has been played (`share`, 0 to 1): a few weeks say less
// about who will be picked than half a season does. Straight lines between the
// fitted `stages` [{ share, beta }] (scripts/bake-awards.mjs), from zero.
export function allStarBeta(stages, share) {
  let a = { share: 0, beta: 0 };
  for (const b of stages) {
    if (share <= b.share) return a.beta + (b.beta - a.beta) * Math.max(0, share - a.share) / (b.share - a.share);
    a = b;
  }
  return a.beta;
}

// All-Star odds on the season so far, with nothing projected. `players` are
// { key, x, conf }: VA+ so far per game their team has played, so a missed game
// counts as zero. Returns key -> { all, conf }: the chance of one of `places`
// league-wide, and of half of them in the player's own conference. The field is
// the `pool` best, as in the fit; anyone else is absent.
export function allStarOdds(players, { stages, pool }, share, places) {
  const beta = allStarBeta(stages, share), out = new Map();
  const field = [...players].sort((a, b) => b.x - a.x).slice(0, pool);
  selectionOdds(field.map((p) => p.x), places, beta).forEach((all, i) => out.set(field[i].key, { all, conf: 0 }));
  for (const c of new Set(field.map((p) => p.conf).filter(Boolean))) {
    const own = field.filter((p) => p.conf === c);
    selectionOdds(own.map((p) => p.x), places / 2, beta).forEach((v, i) => { out.get(own[i].key).conf = v; });
  }
  return out;
}

// Can a player still reach the awards' games rule? `g` is the games he has
// played and `left` the most he can still play: his team's games to come, less
// those a reported injury will cost him. With no injury, that is 17 or fewer
// games missed of an 82-game season.
export const canReachMinGames = (g, left) => g + left >= AWARD_MIN_GAMES;

// The board's order for All-NBA: { key, vpg, canQualify } by projected VA+ per
// game, among players who can still reach 65 games. Not by P(All-NBA): that is
// mostly the chance of playing 65 games, and it put a player who makes the
// First Team whenever he qualifies on the Third. The odds sit beside the order.
export const allNbaOrder = (players) =>
  players.filter((p) => p.canQualify).sort((a, b) => b.vpg - a.vpg);

// The three teams: the first fifteen of that order, five a team.
export function allNbaTeams(players) {
  const ranked = allNbaOrder(players);
  return [ranked.slice(0, 5), ranked.slice(5, 10), ranked.slice(10, 15)];
}


// --- Team context: pooling the shared resources ------------------------------
// Each projection above is one player's history, read alone. But a team only
// has so much to go around: 240 minutes a night, one ball per possession to
// shoot or turn over, one assist per made basket at most, and a share of the
// misses to rebound. Put two players who each used 30% of their old teams'
// possessions on one roster, and they can't both keep doing it.
//
// So once every player is on a roster, each shared resource is pooled:
//
//   minutes     the roster's projected minutes
//   usage       shot attempts (FGA, FTA) and turnovers — possessions used
//   assists
//   rebounds    defensive and offensive, separately
//
// For each, the roster's projected level T — total minutes, or for the others
// the total per roster minute, i.e. how concentrated it is — is compared with
// a typical team's (the median over the league's rosters, measured the same
// way), and every player's share is scaled by
//
//   (T / median) ^ −β
//
// β = 1 would force every team to the same total; β = 0 ignores teammates
// entirely. β is fit per resource (scripts/fit-projection-model.mjs) on how
// players actually did on the rosters they actually played for.
//
// Usage can also bend with the player: with δ > 0 a high-usage player gives up
// a smaller share than a role player beside them — the ball finds the star.
//
// Makes scale with attempts (percentages are unchanged), and points are
// rebuilt from them, so a projection that loses shots loses the points with
// them.

export const POOL_KEYS = ["min", "usg", "ast", "drb", "orb"];
const MIN_TEAMS = 20; // a median needs a league; fewer rosters and pooling is skipped

const usageOf = (r) => (r.fga || 0) + 0.475 * (r.fta || 0) + (r.tov || 0);
const poolTotal = {
  min: (r) => r.mp || 0,
  usg: usageOf,
  ast: (r) => r.ast || 0,
  drb: (r) => r.drb || 0,
  orb: (r) => r.orb || 0,
};

const median = (xs) => {
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

function scaleKeys(r, keys, f) {
  const o = { ...r };
  for (const k of keys) if (typeof o[k] === "number") o[k] *= f;
  return o;
}
const rebuildPts = (r) => ({ ...r, pts: 2 * ((r.fgm || 0) - (r.tpm || 0)) + 3 * (r.tpm || 0) + (r.ftm || 0) });
const COUNTS = ["mp", "pts", "ast", "stl", "blk", "tov", "drb", "orb", "fgm", "fga", "tpm", "tpa", "ftm", "fta"];
const POOL_STATS = {
  usg: ["fga", "fgm", "tpa", "tpm", "fta", "ftm", "tov"],
  ast: ["ast"], drb: ["drb"], orb: ["orb"],
};

// `players` are { team, row } (row: projected season totals). Returns rows in
// the same order, each with `pool` — the multiplier each resource applied.
// Players without a team are passed through untouched, and only count toward
// no one's pool.
export function poolTeams(players, pool) {
  const out = players.map((p) => ({ ...p.row, pool: {} }));
  const teams = [...new Set(players.map((p) => p.team).filter(Boolean))];
  if (!pool || teams.length < MIN_TEAMS) return out;
  const members = Object.fromEntries(teams.map((t) => [t, []]));
  players.forEach((p, i) => { if (p.team) members[p.team].push(i); });
  // Minutes pool on the roster's total; the per-minute resources on its
  // CONCENTRATION — the total per roster minute — so a deep roster isn't
  // mistaken for a crowded one.
  const ratio = (key) => {
    const tot = Object.fromEntries(teams.map((t) => {
      const x = members[t].reduce((s, i) => s + poolTotal[key](out[i]), 0);
      const m = members[t].reduce((s, i) => s + out[i].mp, 0);
      return [t, key === "min" ? x : m > 0 ? x / m : 0];
    }));
    const med = median(Object.values(tot));
    return Object.fromEntries(teams.map((t) => [t, med > 0 && tot[t] > 0 ? tot[t] / med : 1]));
  };

  // Minutes first: they carry every count with them, rates unchanged.
  if (pool.min) {
    const R = ratio("min");
    players.forEach((p, i) => {
      if (!p.team) return;
      const f = R[p.team] ** -pool.min;
      out[i] = { ...scaleKeys(out[i], COUNTS, f), pool: { ...out[i].pool, min: f } };
    });
  }
  // Then each per-minute resource, measured on the minutes just set.
  for (const key of ["usg", "ast", "drb", "orb"]) {
    const beta = pool[key];
    if (!beta) continue;
    const R = ratio(key);
    // Usage bends with the player's own load (δ): a player's usage per minute
    // over the team's, raised to −δ, so the heavier user cedes less.
    const delta = key === "usg" ? pool.usgDelta || 0 : 0;
    const teamRate = {};
    if (delta) for (const t of teams) {
      const m = members[t].reduce((s, i) => s + out[i].mp, 0);
      teamRate[t] = m > 0 ? members[t].reduce((s, i) => s + usageOf(out[i]), 0) / m : 0;
    }
    players.forEach((p, i) => {
      if (!p.team) return;
      let b = beta;
      if (delta && teamRate[p.team] > 0 && out[i].mp > 0) {
        const rel = usageOf(out[i]) / out[i].mp / teamRate[p.team];
        b = beta * Math.max(0.25, Math.min(2, rel)) ** -delta;
      }
      const f = R[p.team] ** -b;
      out[i] = { ...scaleKeys(out[i], POOL_STATS[key], f), pool: { ...out[i].pool, [key]: f } };
    });
  }
  // Last, who takes the team's possessions. The steps above settle HOW MANY a
  // roster uses; this settles the split. Each player's claim is the usage
  // volume they'd carry on their own (the solo projection), raised to α:
  //
  //   usage_i = team usage · solo_i^α / Σ solo_j^α
  //
  // α = 1 is a split in proportion to solo volume; α > 1 lets the heavier
  // users pull more than their proportion — the star gets the ball. This is
  // the rank-curve idea (best player X shots, second X^n, …) in the form the
  // data supported: a pure rank curve fit far worse than the volumes
  // themselves, and a rank term on top of α added nothing out of sample. α is
  // fit on per-minute usage (scripts/fit-projection-model.mjs); assists and
  // rebounds were tested the same way and stay proportional.
  if (pool.usgAlpha && pool.usgAlpha !== 1) {
    for (const t of teams) {
      const idx = members[t];
      const total = idx.reduce((acc, i) => acc + usageOf(out[i]), 0);
      const w = idx.map((i) => Math.max(1e-9, usageOf(players[i].row)) ** pool.usgAlpha);
      const W = w.reduce((a, b) => a + b, 0);
      idx.forEach((i, k) => {
        const cur = usageOf(out[i]);
        if (!(cur > 0) || !(W > 0)) return;
        const f = (total * w[k]) / W / cur;
        out[i] = { ...scaleKeys(out[i], POOL_STATS.usg, f), pool: { ...out[i].pool, usg: (out[i].pool.usg ?? 1) * f } };
      });
    }
  }
  return out.map((r) => (r.pool.usg ? rebuildPts(r) : r));
}


// --- Rookies: draft slot and the last college season --------------------------
// A rookie has no NBA seasons to read, so the projection starts from what is
// known on draft night, with relationships fit on past draft classes against
// their NBA rookie years (scripts/fit-projection-model.mjs):
//
//   DRAFT SLOT   (data/draft-picks.json; undrafted reads as pick 61) — the
//                strongest public signal of the role a rookie walks into.
//                College stats alone were tried first and couldn't beat
//                "every rookie is an average rookie": they say how well a
//                rookie plays per minute, not whether the minutes come.
//   COLLEGE      the last college season (data/college-<season>.json), when
//                there is one:
//     rates        log NBA index = a + b · log college index + quality terms
//                  + c · log pick, per stat. Both indexes are on their own
//                  league's per-minute rate; the college one is first shrunk
//                  toward 1 by K phantom minutes.
//     percentages  NBA gap to the league = a + b · college gap + … (the gap
//                  shrunk the same way, by attempts)
//     time         minutes and availability on pick, college quality (VA per
//                  40, shrunk), college minutes and years in college
//     years        years in college (counted from the baked college seasons a
//                  player appears in) are the only stand-in for age: a
//                  freshman's 20 VA per 40 and a senior's are different
//                  prospects, so production per year enters too.
//
// Which model a rookie gets (scripts/fit-projection-model.mjs rookieSrc):
//   DRAFTED, with a college season — the PROFILE model: minutes and
//     availability from the pick alone (the pick-only model's), each rate
//     and percentage from the pick plus that stat's college index or gap,
//     each with its own shrinkage. The pick sets how much a rookie plays; the
//     college season says what they do with it — a shot-blocker blocks shots.
//     Held out by class, it cut the per-minute miss on blocks, threes,
//     assists and offensive boards by about 40% against the pick alone and
//     lifted the VA correlation, at about the same average VA miss. (The full college model — on
//     minutes and quality too — made lottery picks worse: college production
//     says little about whether the minutes come.)
//   DRAFTED, no college season (an international) — the pick-only model, the
//     same pieces on log pick alone.
//   UNDRAFTED — the college model at pick 61, where college stats predict
//     little but are all there is; with no college season, not projected.

export const UNDRAFTED_PICK = 61;
export const logPick = (pick) => Math.log(pick > 0 ? Math.min(pick, UNDRAFTED_PICK) : UNDRAFTED_PICK);
const lnIdx = (x) => Math.log(Math.max(0.05, x));

// College per-minute indexes and percentage gaps for one season row.
export function collegeUnits(c, cctx, K = 0, Kp = 0, years = 1) {
  const r = expand(c), mp = r.mp || 0;
  const idx = Object.fromEntries(RATE_KEYS.map((k) => {
    const raw = mp > 0 && cctx.rate[k] > 0 ? (r[k] / mp) / cctx.rate[k] : 1;
    return [k, (mp * raw + K) / (mp + K)];
  }));
  const pct = Object.fromEntries(PCT_KEYS.map(({ key, made, att }) => {
    const a = r[att] || 0;
    const gap = a > 0 ? r[made] / a - cctx.pct[key] : 0;
    return [key, a + Kp > 0 ? (a * gap) / (a + Kp) : 0];
  }));
  const gp = c.gp || c.g || 0;
  // Quality — VA per 40, shrunk toward zero (an average player) by the same
  // phantom minutes, so a 10-minute walk-on with one good night isn't a star.
  return { idx, pct, mpg: gp > 0 ? mp / gp : 0, q: ((c.va || 0) / (mp + Math.max(K, 100))) * 40, yrs: Math.min(4, Math.max(1, years)) };
}

// Feature rows. `u` is collegeUnits (null for the pick-only model), `base` the
// college value of the stat being translated.
export const rookieRateFeatures = (u, base, pick) => (u
  ? [1, base, u.q / 10, u.yrs, u.q / 10 / u.yrs, logPick(pick)]
  : [1, logPick(pick)]);
export const rookieTimeFeatures = (u, pick) => (u
  ? [1, u.q / 10, u.mpg, u.yrs, u.q / 10 / u.yrs, logPick(pick)]
  : [1, logPick(pick)]);

// The profile model's rows: one stat's college index (log) or gap, and the pick.
export const rookieProfileFeatures = (base, pick) => [1, base, logPick(pick)];

// Which model `src` gets — "profile", "pick" or "college" — or null.
export function rookieModelOf(src, rk) {
  const drafted = src.pick < UNDRAFTED_PICK;
  if (drafted && src.college && rk.profile && rk.pickOnly) return "profile";
  if (drafted) return rk.pickOnly ? "pick" : null;
  return src.college && rk.college ? "college" : null;
}

// One rookie's projected season. `src` is { college, cctx, years, pick }
// (college null when there's no college season); `rk` is params.rookie.
export function projectRookie(src, rk, target) {
  const { college: c, cctx, years = 1, pick } = src;
  const kind = rookieModelOf(src, rk);
  if (!kind) return null;
  const dot = (b, x) => x.reduce((acc, v, i) => acc + v * (b[i] ?? 0), 0);
  let idx, pct, m = kind === "college" ? rk.college : rk.pickOnly, x;
  if (kind === "profile") {
    // Each stat shrunk by its own phantom minutes (rates) or attempts (percentages).
    const p = rk.profile;
    idx = Object.fromEntries(RATE_KEYS.map((k) =>
      [k, Math.exp(dot(p.rate[k], rookieProfileFeatures(lnIdx(collegeUnits(c, cctx, p.K[k], 0).idx[k]), pick)))]));
    pct = Object.fromEntries(PCT_KEYS.map(({ key }) =>
      [key, Math.min(0.99, Math.max(0, target.pct[key] + dot(p.pct[key], rookieProfileFeatures(collegeUnits(c, cctx, 0, p.Kp[key]).pct[key], pick))))]));
    x = rookieTimeFeatures(null, pick);
  } else {
    const u = kind === "college" ? collegeUnits(c, cctx, m.K, m.Kp, years) : null;
    idx = Object.fromEntries(RATE_KEYS.map((k) =>
      [k, Math.exp(dot(m.rate[k], rookieRateFeatures(u, u ? lnIdx(u.idx[k]) : 0, pick)))]));
    pct = Object.fromEntries(PCT_KEYS.map(({ key }) =>
      [key, Math.min(0.99, Math.max(0, target.pct[key] + dot(m.pct[key], rookieRateFeatures(u, u ? u.pct[key] : 0, pick))))]));
    x = rookieTimeFeatures(u, pick);
  }
  const out = {
    exp: 0, rookie: true, model: kind, idx, pct,
    mpg: Math.min(36, Math.max(4, dot(m.mpg, x))),
    avail: Math.min(0.98, Math.max(0.05, dot(m.avail, x))),
  };
  out.g = Math.max(1, Math.round(out.avail * 82));
  out.row = rebuildRow(out, target, out.g);
  return out;
}


// --- Team wins ---------------------------------------------------------------
// A team's projected record from its roster, fit in
// scripts/fit-projection-model.mjs on every season since 1990-91 — each past
// roster projected from what was known the summer before, against the record
// it actually posted:
//
//   win% = .500 + a · (S − S̄) + b · (last season's win% − .500)
//   S    = Σ_k ρ^k · VA+_k / 82
//
// VA+_k is the team's k-th best player by projected VA+ (VA with projected
// defense), after the team context. A gentle geometric decay (ρ) beat a sum
// of everyone, a top-N sum and a free weight per rank; VA+ beat plain VA and
// USG-ADJ VA; and splitting offense from defense got them weighted alike, so
// one number does. S̄ is the league's mean S that season, so the league
// averages .500. Last season's record carries what rosters can't —
// coaching, system, health — and a version scaled by roster continuity did
// no better than the plain one.

export const vaPlus = (va, dpm, mp) => va + (dpm || 0) * (mp || 0);

export function winScore(vaPlusValues, rho) {
  return [...vaPlusValues].sort((a, b) => b - a).reduce((s, v, k) => s + v * rho ** k, 0) / 82;
}

// { team: { vaPlus: [...], lastPct } } → { team: { winPct, wins } }
export function projectWins(model, teams) {
  const names = Object.keys(teams);
  if (!names.length) return {};
  const score = Object.fromEntries(names.map((t) => [t, winScore(teams[t].vaPlus, model.rho)]));
  const mean = names.reduce((s, t) => s + score[t], 0) / names.length;
  return Object.fromEntries(names.map((t) => {
    const last = teams[t].lastPct ?? 0.5;
    const pct = Math.min(0.95, Math.max(0.05, 0.5 + model.a * (score[t] - mean) + model.b * (last - 0.5)));
    return [t, { winPct: pct, wins: pct * 82 }];
  }));
}
