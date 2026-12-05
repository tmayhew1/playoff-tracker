"use client";

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { TEAMS, TEAM_CONF } from "../teams";
import { combinedLga, lgaForSeason, valueAddParts, ZONES, zoneGames, zoneMinutes } from "../scoring";
import { VABreakdown, VACategoryBreakdown } from "./va-breakdown";
import { defVAInfo, useDefRatings } from "../lib/defense";
import { fetchBakedJson } from "../lib/fetch-cache";
import { GOLD, MIDNIGHT_PURPLE, NEGATIVE_EDGE, fmtG, normalizeName, splitName, teamColor, teamInk, withAlpha } from "../lib/format";
import { buildScopePools, findIndexPlayer } from "../lib/players";
import { UsgAdjChip, lgaScopeFor, usgAdjRows, useSeasonLga, useUsgAdjIndex, useVAMode } from "../lib/va-mode";
import { CompareSlotProvider, useShareReport } from "../lib/share-state";
import { addLiveLines, addLiveLinesToIndex } from "../lib/live-lines";
import { useLiveLines } from "../lib/live-feed";
import { scrollBehavior } from "../lib/motion";
import { usePlayerNav } from "../lib/player-nav";


export function PlayoffLeaderboard({ season, lga, scope = "playoffs", pendingNav = null, onNavigateToPlayer = null, onNavHandled = null, onOpenPlayerSeason = null, onOpenPlayerRun = null, onOpenInLive = null, team = null, onTeam = null }) {
  // `lga` is the REGULAR-SEASON baseline for this season; the playoff one is
  // derived here rather than passed, because this board scores both sides of
  // the season and each scope needs its own (spec §4.8). The rs scope keeps
  // `lga`, the playoffs scope uses `poLga`, and a combined row gets the
  // minutes-weighted mix of the two (scoring.js::combinedLga).
  const poLga = useSeasonLga(season, "po");
  // Combined rows are mixed per row, so they need the mode as a value rather
  // than pre-applied to a season baseline (scoring.js::combinedLga).
  const { usgAdj } = useVAMode();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [rsError, setRsError] = useState(null);
  const [rsLoading, setRsLoading] = useState(false);
  // Full regular-season rows; feeds the rs/combined scopes AND the per-36
  // reference tick in the playoff drill-in.
  const [rsData, setRsData] = useState(null);
  // Which season the currently-loaded data / rsData belong to. Lets the
  // pendingNav effect below tell fresh rows from the previous season's rows
  // still in state during a season switch (the fetch .then hasn't run yet).
  const [dataSeason, setDataSeason] = useState(null);
  const [rsSeason, setRsSeason] = useState(null);
  const [showAll, setShowAll] = useState(false);
  // The team filter. Given `onTeam`, it is the parent's (`team`), shared with
  // the season's month sections so the two always filter alike.
  const [ownTeam, setOwnTeam] = useState(null);
  const teamFilter = onTeam ? team : ownTeam;
  const setTeamFilter = onTeam || setOwnTeam;
  const [expanded, setExpanded] = useState(null);
  // Tap a column header (TOT VA, VA/G) to override the composite default
  // sort. Toggles back to composite if the same column is tapped twice.
  // When the min-games filter is active it forces VA/G ordering regardless
  // — keeps the filter coherent.
  const [sortMode, setSortMode] = useState("composite");
  // When set, leaderboard re-sorts by VA/G and trims to players with at
  // least `minGames` GP — the "show me efficiency at comparable volume"
  // filter — armed by tapping the G header, then a row's G value, so
  // brushing a row's G can't filter by accident.
  const [minGames, setMinGames] = useState(null);
  const [gArmed, setGArmed] = useState(false);
  // Same arming shape on the Player header, for a bigger move: while armed, a
  // player's name leaves By Season entirely and opens that player's career in
  // By Player with this season's row already drilled in. Unarmed, a name tap
  // keeps expanding the row in place — crossing views is never one stray tap.
  const [nameArmed, setNameArmed] = useState(false);
  // Explore hands in its own By Player jump; anywhere else (the Trey vs
  // Spencer bracket's board) the page-wide one does the same job.
  const pageGoToPlayer = usePlayerNav();
  const openPlayerSeason = typeof onOpenPlayerSeason === "function"
    ? onOpenPlayerSeason
    : pageGoToPlayer ? (t) => pageGoToPlayer({ ...t, scope }) : null;
  const canOpenPlayer = !!openPlayerSeason;
  // Only one column armed at a time; two dotted-underline hints at once reads
  // as ambiguous about what the next tap does.
  const armName = () => { setGArmed(false); setNameArmed((v) => !v); };
  const armG = () => { setNameArmed(false); setGArmed((v) => !v); };
  // Name of the player whose G cell was just tapped, so we can scroll
  // their row into view after the list re-sorts/filters.
  const [pendingScrollName, setPendingScrollName] = useState(null);
  // Set when a team-only navigation lands (a By Player team card): there's no
  // row to scroll to, so bring the whole card into view instead.
  const [pendingScrollCard, setPendingScrollCard] = useState(false);
  // A comparison riding along with an incoming navigation — the compare
  // panel's career-year gate moves the board to one player's season and wants
  // the card that opens there to already be comparing against the other
  // player's season for the same career year. Held as { rowKey, compare } so
  // only the row the navigation opened picks it up, and cleared once that
  // row's breakdown has taken it.
  const [navCompare, setNavCompare] = useState(null);
  const clearNavCompare = useCallback(() => setNavCompare(null), []);
  // VA vs VA+ (VA + defensive net rating). VA+ re-scores the whole board:
  // sort, the TOT/VA-G columns, and the bar widths all switch.
  const [metric, setMetric] = useState("va"); // "va" | "vaPlus"
  // Scroll-driven pinned header. Rather than position:sticky (which leaves a
  // ghost white bar on iOS Safari after un-sticking), we render the header a
  // second time in a position:fixed overlay, but ONLY while the card straddles
  // the top of the viewport — mounted on demand and fully unmounted otherwise,
  // so nothing can linger. `fixedBar` holds the overlay's horizontal geometry
  // (matched to the card) or null when it shouldn't show.
  const [fixedBar, setFixedBar] = useState(null);
  // Same trick at the other end: while the list is expanded, the "Show top 10"
  // button sits far below the fold, so mirror it into a fixed bar pinned to
  // the bottom of the viewport. Only in the DOM while the real button is off
  // screen and the card still covers the bottom edge.
  const [fixedFooter, setFixedFooter] = useState(null);
  const cardElRef = useRef(null);
  const headerFlowRef = useRef(null);
  const footerFlowRef = useRef(null);
  const [cardMounted, setCardMounted] = useState(false);
  const setCardEl = useCallback((node) => { cardElRef.current = node; setCardMounted(!!node); }, []);
  useEffect(() => {
    if (!cardMounted) return;
    const measure = () => {
      const card = cardElRef.current;
      if (!card) return;
      const r = card.getBoundingClientRect();
      const h = headerFlowRef.current?.offsetHeight || 56;
      // Show once the card's top has scrolled above the viewport, and hide
      // again once its bottom rises past one header's height (so the overlay
      // releases as the leaderboard scrolls off, like a sticky would).
      const show = r.top < 0 && r.bottom > h;
      const geom = { left: Math.round(r.left), width: Math.round(r.width) };
      const sameGeom = (prev, next) => prev && prev.left === next.left && prev.width === next.width;
      setFixedBar((prev) => {
        if (!show) return prev === null ? prev : null;
        return sameGeom(prev, geom) ? prev : geom;
      });
      const footer = footerFlowRef.current;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      const fh = footer?.offsetHeight || 34;
      // Mirror the footer only while the real one is below the fold and the
      // card still reaches the bottom edge of the viewport — so the pinned
      // bar hands off to the in-flow button rather than doubling up with it.
      const showFooter = !!footer
        && footer.getBoundingClientRect().top > vh - fh
        && r.top < vh - fh;
      setFixedFooter((prev) => {
        if (!showFooter) return prev === null ? prev : null;
        return sameGeom(prev, geom) ? prev : geom;
      });
    };
    let raf = 0;
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure(); }); };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    // Expanding a row (or toggling show-all) resizes the card without any
    // scroll event, which would otherwise strand both overlays stale.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onScroll) : null;
    if (ro) ro.observe(cardElRef.current);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (ro) ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [cardMounted]);
  const defs = useDefRatings();
  const defScope = scope === "playoffs" ? "po" : "rs";
  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    setShowAll(false);
    setTeamFilter(null);
    setSortMode("composite");
    setMinGames(null);
    setGArmed(false);
    setNameArmed(false);
    setPendingScrollName(null);
    setNavCompare(null);
    setExpanded(null);
    setRsData(null);
    setRsError(null);
    setDataSeason(null);
    setRsSeason(null);
    setLoading(true);
    setRsLoading(true);
    fetchBakedJson(`/api/leaderboard?season=${season}`)
      .then((d) => { if (!cancelled) { setData(d); setDataSeason(season); } })
      .catch((e) => !cancelled && setError(e.message || "Load failed"))
      .finally(() => !cancelled && setLoading(false));
    // Regular-season totals load independently so a slow BR fetch doesn't
    // block the playoff leaderboard; in playoff scope they only feed the
    // reference tick, in the other scopes they're the data itself.
    fetchBakedJson(`/api/regular-season?season=${season}`)
      .then((d) => { if (!cancelled && Array.isArray(d.players)) { setRsData(d); setRsSeason(season); } })
      .catch((e) => !cancelled && setRsError(e.message || "Load failed"))
      .finally(() => !cancelled && setRsLoading(false));
    return () => { cancelled = true; };
  }, [season]); // eslint-disable-line react-hooks/exhaustive-deps -- setTeamFilter is a state setter

  // The season in progress is baked through last night; tonight's games, and
  // any the bake hasn't caught up to, come from ESPN as they're played and
  // ride on top (lib/live-lines.js), a game in progress counting toward G as
  // the share of it played.
  const live = useLiveLines(season, rsSeason === season && rsData?.partial ? rsData.through : null);

  // Regular-season rows in leaderboard shape: gp/reb aliases plus VA + EFF
  // computed against the season's league baselines (rs bakes don't carry VA).
  const rsPlayers = useMemo(() => {
    if (!rsData?.players?.length) return null;
    const shape = (p) => {
      const parts = valueAddParts(p, lga);
      return { ...p, gp: p.g, reb: (p.drb || 0) + (p.orb || 0), va: parts.va, eff: parts.efficiency, games: [] };
    };
    return addLiveLines(rsData.players, live?.lines).map(shape);
  }, [rsData, lga, live]);

  // Playoff rows arrive from /api/leaderboard with `va` already baked against
  // the standard baseline. Under USG-ADJ they are re-priced in place — the
  // volume term's two modes differ by a closed form, so nothing has to be
  // re-derived from the box score (lib/va-mode.js::usgAdjRows). The other two
  // scopes are scored here from the box score and pick the mode up through
  // `lga` on their own.
  const poPlayers = useMemo(() => usgAdjRows(data?.players, poLga), [data, poLga]);

  const rsLookup = useMemo(() => {
    if (!rsData?.players?.length) return null;
    const bySlug = {}, byName = {}, byNorm = {};
    for (const p of rsData.players) {
      if (p.slug) bySlug[p.slug] = p;
      // Multiple players can share a name; the leaderboard prefers slug,
      // but a name lookup is the fallback for the ESPN/live path where
      // we don't have a BR slug. Keeping the *first* row is fine — the
      // bake/route already prefers the TOT row when one exists.
      if (!p.name) continue;
      if (!byName[p.name]) byName[p.name] = p;
      const n = normalizeName(p.name);
      if (n && !byNorm[n]) byNorm[n] = p;
    }
    return { bySlug, byName, byNorm };
  }, [rsData]);

  // Combined scope: playoff rows absorb their regular-season counterpart
  // (slug join, then normalized name), regular-season-only players are kept,
  // VA/EFF recomputed on the summed totals. If the season has no rs bake yet
  // this falls back to the playoff rows alone.
  const combinedPlayers = useMemo(() => {
    if (!data?.players?.length) return null;
    const bySlug = new Map(), byNorm = new Map();
    for (const r of rsPlayers || []) {
      if (r.slug) bySlug.set(r.slug, r);
      const n = normalizeName(r.name);
      if (n && !byNorm.has(n)) byNorm.set(n, r);
    }
    const used = new Set();
    const rows = data.players.map((p) => {
      const r = (p.slug && bySlug.get(p.slug)) || byNorm.get(normalizeName(p.name)) || null;
      if (r) used.add(r);
      const sum = { name: p.name, slug: p.slug || r?.slug, team: p.team, gp: (p.gp || 0) + (r?.gp || 0), games: [] };
      // Includes the shot-distance zone m/a keys (z03m/z03a/...) alongside
      // the box-score fields, so this combined row still carries zone data
      // for the compare card's 2-Pointers zone rows and the closest-comps
      // Shooting metric — both were silently disabled here before, since this
      // list predates the zones feature and summed the box score fields
      // only.
      for (const k of ["mp", "pts", "ast", "stl", "blk", "tov", "drb", "orb", "fgm", "fga", "tpm", "tpa", "ftm", "fta",
                        ...ZONES.flatMap((z) => [z.mKey, z.aKey])]) {
        sum[k] = (p[k] || 0) + (r ? r[k] || 0 : 0);
      }
      sum.reb = sum.drb + sum.orb;
      // A regular-season half tonight's games have moved keeps its zones at the
      // last bake (lib/live-lines.js), so the sum reads them over what that
      // bake covered too.
      if (r?.zoneGp != null) {
        sum.zoneGp = (p.gp || 0) + zoneGames(r);
        sum.zoneMp = (p.mp || 0) + zoneMinutes(r);
      }
      // Two lines from two leagues, so the mix of their two baselines — which
      // for every per-minute term is exactly the two halves scored separately
      // and added, while staying one object the category bars can sum against.
      sum.lga = combinedLga(season, r?.mp || 0, p.mp || 0, usgAdj);
      const parts = valueAddParts(sum, sum.lga);
      sum.va = parts.va;
      sum.eff = parts.efficiency;
      return sum;
    });
    for (const r of rsPlayers || []) {
      if (!used.has(r)) rows.push(r);
    }
    return rows;
  }, [data, rsPlayers, lga, season, usgAdj]);

  // League-context pools for the category drill-ins (same panel as By
  // Player). The scope index is a multi-MB payload, so it's fetched lazily on
  // first row expand and cached per scope — and shared with By Player through
  // fetchBakedJson, so whichever view loads it first pays the cost.
  const [ctxByScope, setCtxByScope] = useState({});
  // Same index By Player reads, re-priced the same way when USG-ADJ is on, so
  // a category's league ranking matches the board it was opened from.
  // Re-priced in the SCOPE the pool was fetched for: a playoff pool is playoff
  // rows and re-prices against the playoff baseline (spec §4.8). Left on the
  // regular season it would rank a playoff card against a differently-scored
  // field.
  //
  // The board's live lines (games the bake hasn't caught up to) ride on the
  // index's season-so-far rows too, so the card opened from a row ranks that
  // same row — ESPN's box scores — in a field moved as far, until the next
  // bake folds them in (lib/live-lines.js).
  const ctxLive = useMemo(() => {
    const idx = ctxByScope[scope] || null;
    if (scope === "playoffs" || rsSeason !== season) return idx;
    // Priced at the standard baseline, as /api/players priced the rest of the
    // index: useUsgAdjIndex below adds the USG-ADJ delta on top, so the
    // mode-aware `lga` here would count it twice.
    const std = lgaForSeason(season);
    return addLiveLinesToIndex(idx, season, live?.lines, (row) => valueAddParts(row, std).va);
  }, [ctxByScope, scope, rsSeason, season, live]);
  const ctxPlayers = useUsgAdjIndex(ctxLive, lgaScopeFor(scope));
  useEffect(() => {
    if (expanded == null || ctxByScope[scope]) return;
    let cancelled = false;
    fetchBakedJson(`/api/players?scope=${scope}`)
      .then((d) => { if (!cancelled) setCtxByScope((c) => ({ ...c, [scope]: d.players || [] })); })
      .catch(() => {}); // context is an enhancement; the breakdown works without it
    return () => { cancelled = true; };
  }, [expanded, scope, ctxByScope]);
  const ctxPools = useMemo(() => (ctxPlayers ? buildScopePools(ctxPlayers) : null), [ctxPlayers]);
  const contextFor = (p) => {
    if (!ctxPools) return null;
    const self = findIndexPlayer(ctxPlayers, p, p.season);
    if (!self) return null;
    // onNavigateToPlayer lets a compare panel's compared-player chip jump the
    // leaderboard to that player's season, filtered to their team with their
    // row open (see the pendingNav effect below).
    // onNavigateToRun is the same chip pointing at a POOLED side (a compared
    // run, or a career-year selection made in the panel's own chart). A run has
    // no season for this board to switch to, so that one crosses over to By
    // Player with those seasons ticked — the only place a run has a home.
    return { ...ctxPools, self, scope, season, onNavigateToPlayer, onNavigateToRun: onOpenPlayerRun };
  };

  useEffect(() => {
    if (!pendingScrollName) return;
    const sel = `[data-player-row="${pendingScrollName.replace(/"/g, '\\"')}"]`;
    const el = document.querySelector(sel);
    if (el) el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    setPendingScrollName(null);
  }, [pendingScrollName]);

  useEffect(() => {
    if (!pendingScrollCard) return;
    cardElRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    setPendingScrollCard(false);
  }, [pendingScrollCard]);

  // Apply an incoming navigation into this board — from a compare panel's
  // compared-player chip, or from a By Player team card with the Team header
  // armed. Both name a player; the team card also names the team. The season
  // prop has already been switched to the target's season by the parent; wait
  // until this scope's rows for that season have loaded, then filter to the
  // player's team, expand their row, and scroll it into view. Matching prefers
  // slug (stable across data sources), falling back to a normalized-name
  // compare, and a target that resolves to no row at all still lands on its
  // team filter rather than on an unchanged board. The [season] reset effect
  // above clears teamFilter/expanded first when the season actually changed,
  // so this always wins the race and its result sticks.
  useEffect(() => {
    if (!pendingNav || pendingNav.season !== season) return;
    // Only act on rows that actually belong to the target season. During a
    // season switch the previous season's data/rsData linger in state (the
    // fetch .then hasn't replaced them yet), and matching against those could
    // both open the wrong row and clear pendingNav before the real rows load —
    // the dataSeason/rsSeason tags gate against that stale window.
    const source = scope === "regular" ? (rsSeason === season ? rsPlayers : null)
      : scope === "combined" ? (dataSeason === season ? combinedPlayers : null)
      : (dataSeason === season ? poPlayers : null);
    if (!source || !source.length) return; // rows for this season not ready yet
    const n = normalizeName(pendingNav.name || "");
    const match = (pendingNav.slug || n)
      ? source.find((p) => (pendingNav.slug && p.slug === pendingNav.slug) || (n && normalizeName(p.name) === n))
      : null;
    // Whatever the target, a leftover min-games filter could trim the very
    // row (or team) the navigation is asking for, so it never survives one.
    setMinGames(null);
    setGArmed(false);
    if (match) {
      // Filter to the matched row's own team rather than the requested one:
      // where the two disagree (a mid-season move recorded differently on
      // either side of the crossing) the requested filter would hide the row
      // we're about to expand.
      const rowKey = `${match.team}:${match.name}`;
      setTeamFilter(match.team);
      setExpanded(rowKey);
      setPendingScrollName(match.name);
      // Hand a comparison the navigation asked for to the row it just opened.
      setNavCompare(pendingNav.compare ? { rowKey, compare: pendingNav.compare } : null);
    } else if (pendingNav.team) {
      // Team-only target, or a player these rows don't carry: no row to open,
      // so filter to the team and bring the whole card into view instead.
      setTeamFilter(pendingNav.team);
      setExpanded(null);
      setPendingScrollCard(true);
      setNavCompare(null);
    }
    onNavHandled?.();
  }, [pendingNav, season, scope, poPlayers, dataSeason, rsPlayers, rsSeason, combinedPlayers, onNavHandled, setTeamFilter]);

  // The open row, and what it's compared with, for the page's link
  // (lib/share-state.js). While a navigation is still waiting on rows, the
  // link keeps naming its target, so a slow load or a reload mid-way doesn't
  // drop the player from the address bar.
  const [rowVs, setRowVs] = useState(null);
  const openSlug = useMemo(() => {
    if (!expanded) return null;
    const src = scope === "regular" ? rsPlayers : scope === "combined" ? combinedPlayers : poPlayers;
    return src?.find((p) => `${p.team}:${p.name}` === expanded)?.slug || null;
  }, [expanded, scope, rsPlayers, combinedPlayers, poPlayers]);
  const waiting = pendingNav?.season === season ? pendingNav : null;
  useShareReport(openSlug
    ? { p: openSlug, vs: rowVs || navCompare?.compare || null }
    : { p: waiting?.slug || null, vs: waiting?.compare || null });

  // The header is abbreviated for space — it shares one line with the USG-ADJ
  // and VA/VA+ chips, and "Regular Season" is the one scope wide enough to wrap
  // them onto a second line on a narrow phone. Even "Reg Season" was a few
  // pixels too wide at 390px, so it is cut to the shortest form still readable
  // as the words it stands for. `scopeLabel` keeps the spelled-out ones for the
  // empty-state sentence below, which has no such constraint and would
  // otherwise read "…in the 1996-97 reg seas board".
  const title = scope === "regular" ? "Reg Seas Leaders"
    : scope === "combined" ? "Combined Leaders"
    : "Playoff Leaders";
  const scopeLabel = scope === "regular" ? "regular season"
    : scope === "combined" ? "combined"
    : "playoff";
  // What has to finish before this scope can render.
  const scopeLoading = scope === "regular" ? rsLoading : scope === "combined" ? (loading || rsLoading) : loading;
  const scopeError = scope === "regular" ? rsError : error;
  if (scopeLoading) {
    return (
      <div className="mb-4 p-3 bg-white border border-stone-300">
        <div className="text-[10px] uppercase tracking-[0.3em] text-stone-500 mb-2">{title}</div>
        <div className="text-[10px] text-stone-500 italic py-2 text-center">Aggregating box scores… (first load may take ~10s)</div>
      </div>
    );
  }
  if (scopeError) {
    return (
      <div className="mb-4 p-3 bg-white border border-stone-300">
        <div className="text-[10px] uppercase tracking-[0.3em] text-stone-500 mb-2">{title}</div>
        <div className="text-[10px] text-red-600 py-2 text-center px-2 break-words">Couldn’t load — {scopeError}</div>
      </div>
    );
  }

  const all = scope === "regular" ? rsPlayers : scope === "combined" ? combinedPlayers : poPlayers;
  if (!all?.length) return null;
  // The baseline a given row is measured against. One per scope, except in the
  // combined scope where it is per-row — a row carries the mix of the two
  // baselines its own minute split earned (a regular-season-only player in that
  // scope carries none, and falls back to the regular season, which is right).
  const lgaOf = (p) => (scope === "regular" ? lga : scope === "combined" ? (p.lga || lga) : poLga);
  // Composite default sort: each axis (Total VA, VA/G) is scored as a
  // fraction of that axis's leader, then summed. So a player at half
  // the leader's volume scores 0.5 on Total VA — not just "rank #2" —
  // and the gap between adjacent finishers tracks the actual magnitude
  // difference rather than a flat one-rank penalty. Negative values
  // stay negative (a -10 VA against a max of 100 scores -0.10 on that
  // axis), which pulls the composite down to match below-replacement
  // production. Higher composite = better.
  //
  // Two axes, not three: an earlier version added a third "VA/G vs
  // peers with >= my GP" axis, but with magnitude scoring it just
  // doubled the rate signal — high-GP players almost always max their
  // own narrow cohort (free 1.0) and low-GP players' cohort is everyone
  // (so it equals the overall VA/G score exactly). Volume + rate is
  // the clean orthogonal split.
  // The active total for a row — VA, or VA+ (VA + dVA) when the toggle is on.
  // dVA is 0 when a player-season has no rating, so VA+ always exists.
  const vaOf = (p) => metric === "vaPlus"
    ? (p.va || 0) + (defVAInfo(p, p.mp, lgaOf(p), defs, season, defScope)?.dva || 0)
    : (p.va || 0);
  const vaPerG = (p) => vaOf(p) / Math.max(1, p.gp);
  const safeRatio = (v, max) => (max > 0 ? v / max : 0);
  const maxVA = Math.max(...all.map((p) => vaOf(p)));
  const maxVAperG = Math.max(...all.map((p) => vaPerG(p)));
  const composite = (p) =>
    safeRatio(vaOf(p), maxVA) + safeRatio(vaPerG(p), maxVAperG);

  // Min-games filter forces VA/G order. Otherwise honour the column
  // header the user clicked (composite by default). Total VA is the
  // explicit tiebreaker for the composite + VA/G sorts so the order
  // doesn't quietly drift if the server-side input order ever shifts.
  const effectiveSort = minGames != null ? "vaPerG" : sortMode;
  const sortedAll =
    effectiveSort === "totalVA" ? [...all].sort((a, b) => vaOf(b) - vaOf(a)) :
    effectiveSort === "vaPerG"  ? [...all].sort((a, b) => vaPerG(b) - vaPerG(a) || vaOf(b) - vaOf(a)) :
                                  [...all].sort((a, b) => composite(b) - composite(a) || vaOf(b) - vaOf(a));
  const teamFiltered = teamFilter ? sortedAll.filter((p) => p.team === teamFilter) : sortedAll;
  const filtered = minGames != null ? teamFiltered.filter((p) => p.gp >= minGames) : teamFiltered;
  const shown = (showAll || teamFilter || minGames != null) ? filtered : filtered.slice(0, 10);

  // seriesIdx → round lookup, so each game row can carry its round into
  // the VABreakdown drill-in title ("Western Semis vs. MIN" etc.). `data` can
  // still be null here in regular scope, which doesn't wait for the (slow)
  // playoff aggregation it doesn't use.
  const roundBySeries = Object.fromEntries(
    (data?.series || []).map((s) => [s.idx, s.round])
  );

  // The header (title + toggle + filter chips + column labels), rendered both
  // in flow inside the card and again in the fixed overlay while pinned.
  const headerBlock = (
    <>
      <div className="px-3 pt-2.5 pb-1.5 text-[10px] uppercase tracking-[0.3em] text-stone-500 border-b border-stone-200 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span>{title}</span>
        {/* Chip group stays glued together and right-aligned (ml-auto); when
            the title + all three chips can't share one line it wraps to its
            own line as a unit instead of the chips compressing (which used to
            break "≥N games" onto two lines when a team filter was also on). */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {/* Which baseline the scoring-volume term uses, and the switch for
              it: the numbers here are otherwise indistinguishable from the
              standard ones, and the pinned header is often all that's on
              screen. Same state as the control under the tab strip, and the
              same chip By Player carries. */}
          <UsgAdjChip />
          {/* VA vs VA+ (adds defensive net rating). Midnight purple when on. */}
          <div className="inline-flex normal-case tracking-normal text-[10px] font-semibold rounded-sm overflow-hidden border" style={{ borderColor: metric === "vaPlus" ? MIDNIGHT_PURPLE : "#d6d3d1" }}>
            <button
              type="button"
              onClick={() => setMetric("va")}
              className="px-1.5 py-0.5"
              style={metric === "va" ? { backgroundColor: MIDNIGHT_PURPLE, color: "#fff" } : { backgroundColor: "#fff", color: "#78716c" }}
              aria-pressed={metric === "va"}
            >VA</button>
            <button
              type="button"
              onClick={() => setMetric("vaPlus")}
              className="px-1.5 py-0.5 border-l"
              style={metric === "vaPlus" ? { backgroundColor: MIDNIGHT_PURPLE, borderColor: MIDNIGHT_PURPLE } : { backgroundColor: "#fff", borderColor: "#d6d3d1" }}
              aria-pressed={metric === "vaPlus"}
            >
              {/* VA+ wears the defensive strip's palette — gold (defense
                  adds) bleeding into red (defense subtracts) — in both
                  states, so the metric is recognizable at a glance. The
                  purple fill, not the text color, marks which side is on. */}
              <span
                style={{
                  backgroundImage: `linear-gradient(100deg, ${GOLD} 20%, #dc2626 90%)`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                  WebkitTextFillColor: "transparent",
                }}
              >VA+</span>
            </button>
          </div>
          {minGames != null && (
            <button
              onClick={() => setMinGames(null)}
              className="normal-case tracking-normal text-[10px] font-semibold px-1.5 py-0.5 border inline-flex items-center gap-1 whitespace-nowrap bg-stone-100 text-stone-700 border-stone-300"
              aria-label="Clear min-games filter"
            >
              ≥{minGames} games <span className="text-stone-400">×</span>
            </button>
          )}
          {teamFilter && (() => {
            const c = teamColor(teamFilter);
            return (
              <button
                onClick={() => setTeamFilter(null)}
                className="normal-case tracking-normal text-[10px] font-semibold px-1.5 py-0.5 border inline-flex items-center gap-1 whitespace-nowrap"
                style={{ backgroundColor: withAlpha(c, 0.14), color: c, borderColor: withAlpha(c, 0.4) }}
                aria-label={`Clear ${teamFilter} filter`}
              >
                {teamFilter} <span className="text-stone-400">×</span>
              </button>
            );
          })()}
        </div>
      </div>
      {scope === "combined" && !rsPlayers && (
        <div className="px-3 py-1.5 text-[9px] italic text-stone-400 border-b border-stone-200">
          Regular-season totals aren’t baked for {season} yet — showing playoff stats only.
        </div>
      )}
      <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 px-1.5 sm:px-2 border-b border-stone-200">
        <span className="w-5 sm:w-6 text-right">#</span>
        <span className="w-8 sm:w-10">Team</span>
        {/* Arming step for the cross-over into By Player: tap Player here
            first, then a player's name — a bare row tap should never leave
            the leaderboard by accident. */}
        {canOpenPlayer ? (
          <button
            type="button"
            onClick={armName}
            className={`flex-1 text-left hit-up uppercase tracking-wider cursor-pointer hover:text-stone-900 ${nameArmed ? "text-stone-900 font-bold underline" : ""}`}
            title="Tap, then tap a player to open this season in their By Player career"
            aria-pressed={nameArmed}
          >
            Player
          </button>
        ) : (
          <span className="flex-1">Player</span>
        )}
        {/* Arming step for the min-games filter: tap G here first, then a
            row's G value — a bare row tap should never filter by accident. */}
        <button
          type="button"
          onClick={armG}
          className={`w-7 sm:w-8 text-right hit-up uppercase tracking-wider cursor-pointer hover:text-stone-900 ${gArmed ? "text-stone-900 font-bold underline" : ""}`}
          title="Tap, then tap a player's G to filter to at least that many games"
          aria-pressed={gArmed}
        >
          G
        </button>
        <span className="hidden sm:block w-8 text-right">PPG</span>
        <span className="hidden sm:block w-9 text-right">EFF</span>
        <span className="hidden sm:block w-8 text-right">RPG</span>
        <span className="hidden sm:block w-8 text-right">APG</span>
        <span className="hidden sm:block w-8 text-right">SPG</span>
        <span className="hidden sm:block w-8 text-right">BPG</span>
        {/* w-14/w-11 (mirrored in the row cells below): "TOT VA+ ▾" needs the
            extra room so the sort caret stays on one line instead of
            stacking under the label in VA+ mode. On a phone every pixel here
            comes straight out of the player column, so both columns run
            narrower and the total sheds its "TOT" — the two VA columns still
            read against each other, and the surnames get the room back. */}
        <button
          type="button"
          onClick={() => {
            setMinGames(null);
            setSortMode(sortMode === "totalVA" ? "composite" : "totalVA");
          }}
          className={`w-11 sm:w-14 text-right whitespace-nowrap hit-up uppercase tracking-wider cursor-pointer hover:text-stone-900 ${effectiveSort === "totalVA" ? "text-stone-900 font-semibold" : ""}`}
          aria-label={metric === "vaPlus" ? "TOT VA+, sort by total VA+" : "TOT VA, sort by total VA"}
          aria-pressed={effectiveSort === "totalVA"}
        >
          <span className="hidden sm:inline">TOT </span>{metric === "vaPlus" ? "VA+" : "VA"}{effectiveSort === "totalVA" ? " ▾" : ""}
        </button>
        <button
          type="button"
          onClick={() => {
            setMinGames(null);
            setSortMode(sortMode === "vaPerG" ? "composite" : "vaPerG");
          }}
          className={`w-10 sm:w-11 text-right whitespace-nowrap hit-up uppercase tracking-wider cursor-pointer hover:text-stone-900 ${effectiveSort === "vaPerG" ? "text-stone-900 font-semibold" : ""}`}
          aria-label={metric === "vaPlus" ? "VA+/G, sort by VA+ per game" : "VA/G, sort by VA per game"}
          aria-pressed={effectiveSort === "vaPerG"}
        >
          {metric === "vaPlus" ? "VA+/G" : "VA/G"}{effectiveSort === "vaPerG" ? " ▾" : ""}
        </button>
      </div>
    </>
  );

  // Collapsing from the pinned bottom bar happens while the user is somewhere
  // deep in the list, and the page is about to lose most of its height — so
  // put them back at the top of the (now short) leaderboard instead of letting
  // the browser clamp their scroll position to an arbitrary spot.
  const collapseFromPinnedBar = () => {
    const card = cardElRef.current;
    const top = card ? card.getBoundingClientRect().top + window.scrollY : null;
    setShowAll(false);
    if (top != null) {
      requestAnimationFrame(() => window.scrollTo({ top: Math.max(0, top - 8) }));
    }
  };

  return (
    <>
    <div ref={setCardEl} className="mb-4 border border-stone-300 bg-white">
      <div ref={headerFlowRef}>{headerBlock}</div>
      {(() => {
        // Defensive strip (VA view only): a thin underline segment spanning
        // the gap between a player's VA and his VA+, plotted on the SAME
        // scale as the team-color bar — gold extending past the bar's end
        // when defense adds value, red backing into it when it subtracts.
        // VA+ view skips it: its main bar already contains dVA.
        const dvaOf = (p) => defVAInfo(p, p.mp, lgaOf(p), defs, season, defScope)?.dva ?? null;
        // Bars follow the active sort: when the list is ordered by VA/G the
        // bar lengths switch to the VA/G scale (each value divided by the
        // player's games), so the widths track the same metric the rows are
        // ranked on; otherwise they stay on the total-VA scale.
        const perG = effectiveSort === "vaPerG";
        const scaleVal = (v, p) => (perG ? v / Math.max(1, p.gp) : v);
        // Bar scale — proportional to abs(value) over the visible list. In VA
        // view the denominator also covers each player's VA+ so the strips'
        // endpoints fit on-scale (the biggest VA+ reaches full width, and
        // the VA bars shrink a notch to make room).
        const maxAbsVa = Math.max(
          ...shown.map((p) => Math.abs(scaleVal(vaOf(p), p))),
          ...(metric === "va" ? shown.map((p) => {
            const d = dvaOf(p);
            return d == null ? 0 : Math.abs(scaleVal((p.va || 0) + d, p));
          }) : []),
          perG ? 0.05 : 0.5,
        );
        return shown.map((p, i) => {
        // Keep the overall rank (1, 7, 13…) even when filters trim the
        // visible list. With the min-games filter on, "overall" means
        // ranked by VA/G, since that's how the list is now ordered.
        const rank = sortedAll.indexOf(p) + 1;
        const rowKey = `${p.team}:${p.name}`;
        const isOpen = expanded === rowKey;
        const tc = teamColor(p.team);
        const badgeStyle = { backgroundColor: withAlpha(tc, 0.14), color: teamInk(p.team), borderColor: withAlpha(tc, 0.4) };
        const rowVa = vaOf(p);
        const barColor = rowVa >= 0
          ? withAlpha(tc, 0.16)
          : withAlpha("#dc2626", 0.10);
        const barPct = (Math.abs(scaleVal(rowVa, p)) / maxAbsVa) * 100;
        // Player's playoff games already chronological from server, with
        // null-va slots for games they sat out inside a series they played
        // (kept so the chart shows a gap and the title uses the true series
        // game number, not the player's appearance count).
        const values = p.games.map((g) => g.va);
        const byGame = p.games.map((g) => g.va == null ? null : ({
          team: p.team, name: p.name, gp: 1, va: g.va,
          mp: g.mp, pts: g.pts, reb: g.reb, drb: g.drb, orb: g.orb,
          ast: g.ast, stl: g.stl, blk: g.blk, tov: g.tov,
          fgm: g.fgm, fga: g.fga, tpm: g.tpm, tpa: g.tpa, ftm: g.ftm, fta: g.fta,
        }));
        const gameContext = p.games.map((g) => ({ opp: g.opp, seriesIdx: g.seriesIdx, seriesGameNumber: g.seriesGameNumber, round: roundBySeries[g.seriesIdx] }));
        const partitions = [];
        for (let j = 1; j < p.games.length; j++) {
          if (p.games[j].seriesIdx !== p.games[j - 1].seriesIdx) partitions.push(j);
        }
        const vaPerG = p.gp > 0 ? rowVa / Math.max(1, p.gp) : 0;
        const { first, last } = splitName(p.name);
        // One flat size for every surname — the column has room for it at
        // 10px. The two hyphenated names past fifteen characters (Gilgeous-
        // Alexander, Alexander-Walker) don't fit on one line at any
        // reasonable size, so those alone wrap, breaking on the hyphen —
        // wrapping mid-word looks worse than truncating, so an unhyphenated
        // outlier (Mamukelashvili, by a few px) truncates instead. sm+ has
        // the room for the whole name on one line at row size.
        const lastCls = `text-[10px] ${last.length > 15 ? "break-words sm:truncate" : "truncate"}`;
        return (
          <div key={rowKey} data-player-row={p.name} className="border-b border-stone-100 last:border-0">
            {/* Bar wraps just the click row, not the expanded breakdown —
                otherwise the team-color tint bleeds through behind the
                whole VABreakdown panel. */}
            <div className="relative overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 pointer-events-none"
                style={{ width: `${barPct}%`, backgroundColor: barColor }}
                aria-hidden
              />
              {/* Defensive strip — a full-length VA+ underline on the bar's
                  own scale: it runs from zero to the player's VA+, so its
                  right edge marks VA+ against the bar's end — reaching past
                  it (gold) when defense adds, stopping short (red) when it
                  subtracts. */}
              {metric === "va" && (() => {
                const dva = dvaOf(p);
                if (dva == null || dva === 0) return null;
                return (
                  <div
                    className="absolute bottom-0 left-0 h-[3px] pointer-events-none"
                    style={{
                      width: `${(Math.abs(scaleVal(rowVa + dva, p)) / maxAbsVa) * 100}%`,
                      backgroundColor: dva > 0 ? withAlpha(GOLD, 0.5) : withAlpha("#dc2626", 0.3),
                    }}
                    aria-hidden
                  />
                );
              })()}
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                aria-label={`${p.name}, ${p.team} — ${isOpen ? "hide" : "show"} value added breakdown`}
                onClick={() => setExpanded(isOpen ? null : rowKey)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setExpanded(isOpen ? null : rowKey);
                }
              }}
              className={`relative w-full flex items-center gap-1.5 sm:gap-2 text-[10px] py-1.5 px-1.5 sm:px-2 text-left cursor-pointer ${isOpen ? "bg-stone-100/60" : ""}`}
            >
              <span className="w-5 sm:w-6 text-right tabular-nums text-stone-500">{rank}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setTeamFilter(teamFilter === p.team ? null : p.team);
                }}
                style={badgeStyle}
                className="w-8 sm:w-10 text-[9px] font-bold uppercase tracking-wider px-1 py-0.5 text-center border hover:brightness-95"
                aria-label={`Filter by ${p.team}`}
              >{p.team}</button>
              {/* Armed, the name crosses over to By Player with this season
                  drilled in; unarmed it falls through (no stopPropagation) so
                  the tap bubbles to the row and expands the breakdown, exactly
                  as a plain name cell always has. */}
              <button
                type="button"
                onClick={(e) => {
                  if (!nameArmed || !canOpenPlayer) return;
                  e.stopPropagation();
                  setNameArmed(false);
                  openPlayerSeason({ season, name: p.name, slug: p.slug || null });
                }}
                className={`flex-1 min-w-0 flex items-center text-left cursor-pointer ${nameArmed && canOpenPlayer ? "text-stone-900 font-semibold" : "text-stone-800"}`}
                aria-label={nameArmed && canOpenPlayer
                  ? `Open ${p.name}’s ${season} season in By Player`
                  : undefined}
              >
                <span className="text-stone-400 mr-1 shrink-0" aria-hidden>{isOpen ? "▾" : "▸"}</span>
                {/* Phone: the given name rides small and grey above the
                    surname, so the surname — the half that identifies the
                    player — gets the whole column instead of sharing it and
                    losing its tail ("Shai Gilgeo…"). Long surnames drop a
                    size or two so they still land whole. From sm up the
                    column has room for one line, and the two parts sit back
                    side by side at the row's own size.

                    The name is still the only part that truncates — the
                    armed chevron sits outside it so a long name can't eat
                    the one mark that says the tap goes somewhere. */}
                <span className={`min-w-0 flex flex-col sm:flex-row sm:items-baseline sm:gap-1 leading-[1.1] ${nameArmed && canOpenPlayer ? "underline decoration-dotted" : ""}`}>
                  {first && <span className="truncate text-[8px] text-stone-500 sm:text-[10px] sm:text-inherit sm:shrink-0">{first}</span>}
                  <span className={lastCls}>{last}</span>
                </span>
                {nameArmed && canOpenPlayer && <span className="text-[8px] ml-0.5 shrink-0" aria-hidden>›</span>}
              </button>
              {/* A game in progress: G is fractional, and a "Live →" tag
                  above it opens that game on the Live tab. */}
              <span className="w-7 sm:w-8 shrink-0 flex flex-col items-end leading-tight">
                {p.live && (
                  <button
                    type="button"
                    onClick={(e) => {
                      if (!onOpenInLive) return;
                      e.stopPropagation();
                      onOpenInLive({ date: p.live.date, name: p.name, team: p.team });
                    }}
                    className="text-[7px] sm:text-[8px] font-bold uppercase tracking-wide text-red-600 whitespace-nowrap inline-flex items-center gap-0.5 hover:underline"
                    aria-label={`${p.name} is playing now — open the game on the Live tab`}
                  ><span className="inline-block w-1 h-1 rounded-full bg-red-600 animate-pulse" aria-hidden />Live →</button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    // Unarmed tap on an inactive G is treated as a mis-tap: fall
                    // through (no stopPropagation) so it bubbles to the row and
                    // opens the breakdown, instead of doing nothing.
                    if (!gArmed && minGames !== p.gp) return;
                    e.stopPropagation();
                    const next = minGames === p.gp ? null : p.gp;
                    setMinGames(next);
                    setGArmed(false);
                    if (next != null) setPendingScrollName(p.name);
                  }}
                  className={`text-right tabular-nums cursor-pointer ${gArmed || minGames === p.gp ? "hover:text-stone-900 hover:underline" : ""} ${minGames === p.gp ? "font-semibold text-stone-900" : gArmed ? "text-stone-700 underline decoration-dotted" : "text-stone-500"}`}
                  aria-label={gArmed ? `Filter to players with at least ${fmtG(p.gp)} games` : `${fmtG(p.gp)} games${p.live ? ", one in progress" : ""} (tap the G header to enable filtering)`}
                >{fmtG(p.gp)}</button>
              </span>
              <span className="hidden sm:block w-8 text-right tabular-nums font-bold text-stone-900">{(p.pts / p.gp).toFixed(1)}</span>
              <span className={`hidden sm:block w-9 text-right tabular-nums font-semibold ${p.eff / p.gp < 0 ? "text-red-600" : "text-stone-700"}`}>{(p.eff / p.gp).toFixed(1)}</span>
              <span className="hidden sm:block w-8 text-right tabular-nums text-stone-600">{(p.reb / p.gp).toFixed(1)}</span>
              <span className="hidden sm:block w-8 text-right tabular-nums text-stone-600">{(p.ast / p.gp).toFixed(1)}</span>
              <span className="hidden sm:block w-8 text-right tabular-nums text-stone-600">{(p.stl / p.gp).toFixed(1)}</span>
              <span className="hidden sm:block w-8 text-right tabular-nums text-stone-600">{(p.blk / p.gp).toFixed(1)}</span>
              <span className={`w-11 sm:w-14 text-right tabular-nums font-bold ${rowVa < 0 ? "text-red-600" : "text-stone-900"}`}>{rowVa.toFixed(1)}</span>
              <span className={`w-10 sm:w-11 text-right tabular-nums ${vaPerG < 0 ? "text-red-600" : "text-stone-700"}`}>{vaPerG.toFixed(2)}</span>
              </div>
              {/* Below replacement: a light rule down the row's right edge.
                  Last in the row so it paints over the open-row wash rather
                  than under it, and pointer-transparent so it stays out of the
                  way of the tap that opens the breakdown. */}
              {rowVa < 0 && (
                <div
                  className="absolute inset-y-0 right-0 w-[3px] pointer-events-none"
                  style={{ backgroundColor: NEGATIVE_EDGE }}
                  aria-hidden
                />
              )}
            </div>
            {isOpen && <CompareSlotProvider value={setRowVs}>{scope === "playoffs" ? (
              <VABreakdown
                p={p}
                lga={poLga}
                rsLga={lga}
                teams={{}}
                rate
                season={season}
                defScope={scope === "playoffs" ? "po" : "rs"}
                gameSeries={values}
                byGame={byGame}
                gameContext={gameContext}
                partitions={partitions}
                useTeamColor
                breakdownTitle="Playoff Breakdown"
                gameTileLabel="Playoff Game"
                enableSeriesDrill
                playerConf={TEAM_CONF[p.team] || TEAMS[p.team]?.conf || null}
                regularSeasonTotals={rsLookup ? (rsLookup.bySlug[p.slug] || rsLookup.byName[p.name] || rsLookup.byNorm[normalizeName(p.name)] || null) : null}
                context={contextFor(p)}
                onPrev={i > 0 ? () => setExpanded(`${shown[i - 1].team}:${shown[i - 1].name}`) : undefined}
                onNext={i < shown.length - 1 ? () => setExpanded(`${shown[i + 1].team}:${shown[i + 1].name}`) : undefined}
                showDRating={metric === "vaPlus"}
                pendingCompare={navCompare?.rowKey === rowKey ? navCompare.compare : null}
                onCompareHandled={clearNavCompare}
              />
            ) : (
              // No per-game logs outside the playoffs — show the season-total
              // per-category breakdown instead, with the same category
              // context drill-ins as the playoff view.
              <VACategoryBreakdown
                player={p}
                lga={lgaOf(p)}
                baseline="NBA"
                season={season}
                context={contextFor(p)}
                showDRating={metric === "vaPlus"}
                pendingCompare={navCompare?.rowKey === rowKey ? navCompare.compare : null}
                onCompareHandled={clearNavCompare}
              />
            )}</CompareSlotProvider>}
          </div>
        );
      });
      })()}
      {shown.length === 0 && (
        <div className="px-3 py-3 text-[10px] text-stone-400 italic text-center">
          No {teamFilter ? `${teamFilter} ` : ""}players in the {season} {scopeLabel} board{minGames != null ? ` with ${minGames}+ games` : ""}.
        </div>
      )}
      {!teamFilter && minGames == null && all.length > 10 && (
        <button
          ref={footerFlowRef}
          onClick={() => setShowAll((s) => !s)}
          className="w-full text-center py-2 text-[10px] uppercase tracking-widest text-stone-500 hover:text-stone-900 border-t border-stone-200"
        >
          {showAll ? "Show top 10" : `Show all (${all.length})`}
        </button>
      )}
    </div>
    {/* Pinned header overlay — position:fixed (not sticky) and only in the DOM
        while scrolled into the leaderboard, aligned to the card's width. */}
    {fixedBar && (
      <div
        className="fixed top-0 z-30 bg-white border-x border-b border-stone-300 shadow-sm"
        style={{ left: fixedBar.left, width: fixedBar.width }}
      >
        {headerBlock}
      </div>
    )}
    {/* Pinned collapse bar — the expanded list's "Show top 10" button mirrored
        to the bottom edge of the viewport, so getting out of a 200-row board
        never requires scrolling to the end of it. */}
    {showAll && fixedFooter && (
      <button
        type="button"
        onClick={collapseFromPinnedBar}
        className="fixed bottom-0 z-30 bg-white border-x border-t border-stone-300 text-center py-4 text-[10px] uppercase tracking-widest text-stone-500 hover:text-stone-900"
        style={{
          left: fixedFooter.left,
          width: fixedFooter.width,
          paddingBottom: "calc(1rem + env(safe-area-inset-bottom))",
          boxShadow: "0 -1px 3px rgba(0,0,0,0.08)",
        }}
      >
        Show top 10
      </button>
    )}
    </>
  );
}
