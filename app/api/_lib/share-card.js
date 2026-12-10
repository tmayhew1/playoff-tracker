import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { valueAddParts, valueAddByCategory, lgaForSeason, combinedLga, VA_CATEGORY_KEYS } from "../../scoring";
import { combineRows } from "./player-rows";
import { SCOPE_LABEL } from "../../lib/share-params";
import { withTeamContext } from "./team-context";
import { mergeInjuries, withInjuries } from "../../lib/injuries";
import { seasonToDate } from "./season-to-date";
import { fmtNum } from "../../lib/format";

// The numbers behind a shared link's preview (app/page.js generateMetadata and
// /api/og). Scored exactly as the page scores them: each scope against its own
// baseline, "combined" against the row's own minute split (combineRows is the
// join /api/players uses), USG-ADJ by swapping the baseline.

const DATA = join(process.cwd(), "app", "data");
const fileCache = new Map();

async function readData(name) {
  if (!fileCache.has(name)) {
    fileCache.set(name, readFile(join(DATA, name), "utf8")
      .then((t) => JSON.parse(t))
      .catch(() => null));
  }
  return fileCache.get(name);
}

// One season's rows for a scope, each scored: { row, lga, va }.
// `toDate` lets the season in progress stand in from its box scores, as it
// does in the By Player index (/api/players) a card has to agree with.
async function seasonRows(season, scope, usgAdj, toDate = true) {
  const [po, rs] = await Promise.all([
    scope === "regular" ? null : readData(`leaderboard-${season}.json`),
    // The season in progress before its table is baked: its box scores, added up.
    scope === "playoffs" ? null : readData(`regular-season-${season}.json`).then((d) => d || (toDate ? seasonToDate(season) : null)),
  ]);
  const tag = (d) => (d?.players || []).filter((p) => p.name)
    .map((p) => ({ season, p: p.gp == null && p.g != null ? { ...p, gp: p.g } : p }));
  let rows;
  if (scope === "playoffs") {
    if (!po) return null;
    const lga = lgaForSeason(season, usgAdj, "po");
    rows = tag(po).map(({ p }) => ({ row: p, lga }));
  } else if (scope === "regular") {
    if (!rs) return null;
    const lga = lgaForSeason(season, usgAdj);
    rows = tag(rs).map(({ p }) => ({ row: p, lga }));
  } else {
    if (!rs) return null;
    rows = combineRows(tag(po), tag(rs)).map(({ p }) => ({
      row: p,
      lga: p._po || p._rs ? combinedLga(season, p._rs?.mp || 0, p._po?.mp || 0, usgAdj) : lgaForSeason(season, usgAdj),
    }));
  }
  for (const r of rows) r.va = r.row.mp > 0 ? valueAddParts(r.row, r.lga).va : 0;
  return rows.sort((a, b) => b.va - a.va);
}

// A player-season's card: totals, per-game, rank, and per-category VA.
export async function playerSeasonCard({ slug, season, scope, usgAdj = false, toDate = true }) {
  if (!slug || !season) return null;
  const rows = await seasonRows(season, scope, usgAdj, toDate);
  if (!rows) return null;
  const i = rows.findIndex((r) => r.row.slug === slug);
  if (i < 0) return null;
  const { row, lga, va } = rows[i];
  const gp = row.gp || 0;
  const byCat = valueAddByCategory(row, lga);
  return {
    slug, season, scope, usgAdj,
    scopeLabel: SCOPE_LABEL[scope],
    name: row.name,
    team: row.team,
    gp,
    va,
    vaPerG: gp ? va / gp : 0,
    rank: i + 1,
    of: rows.length,
    cats: VA_CATEGORY_KEYS.map((k) => ({ key: k, va: byCat[k] || 0, perG: gp ? (byCat[k] || 0) / gp : 0 })),
  };
}

// A pooled run of one player's seasons, shaped like a player-season card: the
// seasons' VA, games and category VA summed (a run's VA is exactly what its
// seasons added up to — lib/multi-season.js), team the one most games went to.
export async function playerRunCard({ slug, seasons, scope, usgAdj = false }) {
  if (!slug || !seasons?.length) return null;
  const cards = (await Promise.all(seasons.map((season) => playerSeasonCard({ slug, season, scope, usgAdj })))).filter(Boolean);
  if (!cards.length) return null;
  if (cards.length === 1) return cards[0];
  const gp = cards.reduce((n, c) => n + c.gp, 0);
  const va = cards.reduce((n, c) => n + c.va, 0);
  const byTeam = new Map();
  for (const c of cards) byTeam.set(c.team, (byTeam.get(c.team) || 0) + c.gp);
  const team = [...byTeam.entries()].sort((x, y) => y[1] - x[1])[0][0];
  const tag = (x) => `’${x.slice(5)}`;
  const yrs = cards.map((c) => c.season).sort();
  return {
    slug, scope, usgAdj, run: true,
    season: `${tag(yrs[0])}–${tag(yrs[yrs.length - 1])}`,
    seasonCount: yrs.length,
    scopeLabel: SCOPE_LABEL[scope],
    name: cards[cards.length - 1].name,
    team, gp, va,
    vaPerG: gp ? va / gp : 0,
    cats: VA_CATEGORY_KEYS.map((k) => {
      const v = cards.reduce((n, c) => n + (c.cats.find((x) => x.key === k)?.va || 0), 0);
      return { key: k, va: v, perG: gp ? v / gp : 0 };
    }),
  };
}

// A season board's card: the top of it by total VA.
export async function seasonCard({ season, scope, usgAdj = false, top = 5 }) {
  if (!season) return null;
  const rows = await seasonRows(season, scope, usgAdj);
  if (!rows?.length) return projectedSeasonCard({ season, usgAdj, top });
  return {
    season, scope, usgAdj,
    scopeLabel: SCOPE_LABEL[scope],
    of: rows.length,
    leaders: rows.slice(0, top).map(({ row, va }) => ({
      name: row.name, team: row.team, gp: row.gp || 0, va, vaPerG: row.gp ? va / row.gp : 0,
    })),
  };
}

// The Look Ahead's card (a season with no games yet, only a projection —
// scripts/fit-projection-model.mjs): its projected leaders, priced the way the
// page prices them, against the last season played. Teams are the baked ones;
// the page's live rosters aren't fetched for a preview, nor the live injury
// feed — the reported injuries (data/injuries.json) are applied.
async function projectedSeasonCard({ season, usgAdj, top }) {
  const [proj, inj] = await Promise.all([readData(`projection-${season}.json`), readData("injuries.json")]);
  if (!proj?.players?.length) return null;
  const lga = lgaForSeason(proj.base, usgAdj);
  let players = proj.players.map((p) => ({ ...p, team: /^(TOT|\dTM)$/.test(p.team) ? null : p.team }));
  if (inj?.season === season) players = withInjuries(players, mergeInjuries(inj, []), inj).filter((p) => p.row.g > 0);
  const placed = withTeamContext(players, proj);
  const rows = placed.map((p) => ({ p, va: valueAddParts(p.row, lga).va })).sort((a, b) => b.va - a.va);
  return {
    season, scope: "regular", usgAdj, projected: true,
    scopeLabel: "Look Ahead · Projected",
    of: rows.length,
    leaders: rows.slice(0, top).map(({ p, va }) => ({
      name: p.name, team: p.team || "", gp: p.row.g, va, vaPerG: va / p.row.g,
    })),
  };
}

// The newest season with a baked leaderboard, for links that name no season.
export async function latestSeason() {
  const d = await readData("league-averages.json");
  const seasons = Object.keys(d || {}).filter((s) => /^\d{4}-\d{2}$/.test(s)).sort();
  return seasons[seasons.length - 1] || null;
}

const sign = (n, d = 1) => `${n >= 0 ? "+" : "−"}${fmtNum(Math.abs(n), d)}`;
export { sign };

// Title/description text for a parsed share state — what shows in the link
// preview's text beside the image. null when the link names nothing specific.
export async function shareSummary(st) {
  const base = st.usg ? " (USG-adjusted)" : "";
  if (st.tab && st.tab !== "explore") return null;
  const season = st.view === "player" ? st.ps : st.season;
  // By Player with a pooled run ticked — against another run when it names one.
  if (st.p && st.view === "player" && !st.ps && st.run) {
    const a = await playerRunCard({ slug: st.p, seasons: st.run, scope: st.scope, usgAdj: st.usg });
    if (a) {
      const label = (c) => (c.run ? c.season : `’${c.season.slice(5)}`);
      const b = st.vs
        ? await playerRunCard({ slug: st.vs.slug, seasons: st.vs.seasons || [st.vs.season], scope: st.scope, usgAdj: st.usg })
        : null;
      if (b) {
        return {
          kind: "compare", a, b,
          title: `${a.name} ${label(a)} vs ${b.name} ${label(b)}`,
          description: `${a.scopeLabel}${base} · ${a.name}: ${sign(a.vaPerG, 2)} VA/G over ${a.gp} G · ${b.name}: ${sign(b.vaPerG, 2)} VA/G over ${b.gp} G`,
        };
      }
      return {
        kind: "player", a,
        title: `${a.name} ${label(a)} ${a.scopeLabel}: ${sign(a.va)} VA`,
        description: `${sign(a.vaPerG, 2)} VA/G over ${a.gp} games${base}`,
      };
    }
  }
  if (st.p) {
    // By Player with no season open is the player's career page: career VA in
    // the text, and the best season's breakdown on the card.
    if (!season) {
      const c = await careerCard(st.p, st.scope, st.usg);
      if (!c) return null;
      return {
        kind: "career", a: c.best, career: c,
        title: `${c.best.name}: ${sign(c.va)} career VA`,
        description: `${c.best.scopeLabel}${base} · ${c.seasons} seasons · best ${c.best.season} ${sign(c.best.va)} (${sign(c.best.vaPerG, 2)} VA/G)`,
      };
    }
    const a = await playerSeasonCard({ slug: st.p, season, scope: st.scope, usgAdj: st.usg });
    if (!a) return null;
    if (st.vs) {
      const b = await playerSeasonCard({ slug: st.vs.slug, season: st.vs.season, scope: st.scope, usgAdj: st.usg });
      if (b) {
        return {
          kind: "compare", a, b,
          title: `${a.name} ’${a.season.slice(5)} vs ${b.name} ’${b.season.slice(5)}`,
          description: `${a.scopeLabel}${base} · ${a.name}: ${sign(a.vaPerG, 2)} VA/G · ${b.name}: ${sign(b.vaPerG, 2)} VA/G`,
        };
      }
    }
    const topCats = [...a.cats].sort((x, y) => y.va - x.va).slice(0, 2)
      .map((c) => `${c.key} ${sign(c.va)}`).join(", ");
    return {
      kind: "player", a,
      title: `${a.name} ${a.season} ${a.scopeLabel}: ${sign(a.va)} VA`,
      description: `${sign(a.vaPerG, 2)} VA/G over ${a.gp} games · #${fmtNum(a.rank)} of ${fmtNum(a.of)}${base} · ${topCats}`,
    };
  }
  if (st.view !== "player" && st.season) {
    const s = await seasonCard({ season: st.season, scope: st.scope, usgAdj: st.usg });
    if (!s) return null;
    return {
      kind: "season", s,
      title: s.projected ? `${s.season} Look Ahead — projected Value Added leaders` : `${s.season} ${s.scopeLabel} — Value Added leaders`,
      description: s.leaders.slice(0, 3).map((l, i) => `${i + 1}. ${l.name} ${sign(l.va)}`).join(" · ") + base,
    };
  }
  return null;
}

// A player's career in a scope: total VA, season count, and the best season
// (by total VA). Walks every baked season; the files are cached per process.
export async function careerCard(slug, scope, usgAdj = false) {
  const last = await latestSeason();
  if (!last) return null;
  let best = null, va = 0, seasons = 0;
  for (let y = Number(last.slice(0, 4)); y >= 1980; y--) {
    const season = `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
    const c = await playerSeasonCard({ slug, season, scope, usgAdj });
    if (!c) continue;
    va += c.va; seasons += 1;
    if (!best || c.va > best.va) best = c;
  }
  return best ? { best, va, seasons } : null;
}
