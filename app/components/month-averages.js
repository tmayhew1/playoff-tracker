"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { VABreakdown } from "./va-breakdown";
import { MonthlyVAChart } from "./charts";
import { fetchBakedJson } from "../lib/fetch-cache";
import { monthBoxes, monthMarks, monthRows, peekBoxes, peekMonthly, nextRecentCount, RECENT_COUNTS, recentGames, seasonMonthly } from "../lib/month-tables";
import { aggregateSnapshots } from "../lib/players";
import { fmtNum, normalizeName, teamColor, teamInk, withAlpha } from "../lib/format";
import { VA_GROUPS, catVATotal } from "../lib/va";
import { usePlayerArm } from "../lib/player-nav";
import { scrollBehavior } from "../lib/motion";

// A month's league-wide leaders: every player who played in the month, best
// Value Added per game first — the regular season's Series Averages. Box
// scores and the scored table come from lib/month-tables.js, which for a
// baked season has usually loaded and scored them already while the page was
// idle; otherwise they load the first time the section is opened. They are
// priced against `lga`, so the USG-ADJ switch re-ranks the table without
// reloading it. `allMonths` is the whole season, for an open row's
// VA-by-month chart, whose other months can be tapped to read the player's
// breakdown for that month instead. The month's team filter (`team`,
// `onTeam`) belongs to the month section, which filters its games by it too;
// tapping a row's team sets it from here; the section's picker sits in the
// month's own header.
// view null: Basic / By Category follows the screen width (lib/use-wide.js).
const DEFAULT_DISPLAY = { view: null, category: null, rate: "perG" };

// `focusName` (a category card's "Recent games") opens that player's row and
// brings it to the top of the screen once the month's box scores are in,
// reading `focusCat` (the card's category, e.g. "3-Pointers") if given, then
// `onFocusHandled` lets the jump go. Every open row reads the player's last
// ten games (or 15 or 20, tapping its heading) as of this month's end (lib/month-tables.js recentGames), with
// his season by month in the bars above to drill into a month. `onOpenGame({ date, team, name })`
// opens a game from an open row's breakdown (its selected game's label) —
// this month's, or another month's read from the chart.
//
// `open` and `onOpenChange` are the month section's, which decides whether the
// table starts open and carries that from month to month.
export function MonthAverages({ month, allMonths, lga, season, team = null, onTeam, focusName = null, focusCat = null, onFocusHandled = null, onOpenGame = null, open, onOpenChange: setOpen }) {
  // Tap Player, then a name, to open that player's season in By Player.
  const arm = usePlayerArm();
  const year = month.key.slice(0, 4);
  const [boxes, setBoxes] = useState(() => peekBoxes(season, month));
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [showAll, setShowAll] = useState(false);
  // A one-game spot-up can top a per-game table, so it opens qualified to
  // players with at least half the most games anyone in view played this
  // month (the team's own, under a team filter); the chip clears it. A new
  // team filter goes back to that default.
  const [minGames, setMinGames] = useState(undefined);
  useEffect(() => { setMinGames(undefined); }, [team]);
  // The month an open row's breakdown reads, when another month's bar was
  // tapped; null reads this month.
  const [viewKey, setViewKey] = useState(null);
  // The open breakdown's Basic / By Category, tapped row and Per 36 / Per G,
  // held here so they carry over when another month's bar swaps the card's
  // month in (the card remounts per month). A new row starts fresh.
  const [display, setDisplay] = useState(DEFAULT_DISPLAY);
  const [rsLookup, setRsLookup] = useState(null);
  // The season's VA per game by month, for an open row's chart: usually
  // built already (lib/month-tables.js warmSeason); otherwise loaded the first
  // time a row is opened, and again under a new baseline.
  const [monthly, setMonthly] = useState(() => peekMonthly(season, allMonths, lga));
  const [seasonProgress, setSeasonProgress] = useState(null);
  // How many recent games an open row reads: tapping its heading cycles
  // 10 → 15 → 20 → 10, skipping a count that would show the same games (11
  // games: 10 → 11 → 10), and the count carries over to the next row opened.
  const [recentCount, setRecentCount] = useState(RECENT_COUNTS[0]);
  // The open row's last games through this month, once the season is in.
  const recentName = expanded;
  const recent = useMemo(() => (expanded && monthly ? recentGames(season, allMonths, lga, expanded, { through: month.key, count: recentCount }) : null),
    [expanded, monthly, season, allMonths, lga, month.key, recentCount]);
  const nextCount = useMemo(() => (expanded && monthly
    ? nextRecentCount(recentCount, (c) => recentGames(season, allMonths, lga, expanded, { through: month.key, count: c })?.recent.length ?? 0)
    : recentCount), [expanded, monthly, season, allMonths, lga, month.key, recentCount]);
  const cycleRecent = () => setRecentCount(nextCount);

  useEffect(() => {
    if (!open || boxes) return;
    let cancelled = false;
    setError(null);
    monthBoxes(season, month, (p) => { if (!cancelled) setProgress(p); }).then((loaded) => {
      if (cancelled) return;
      if (!loaded.length) setError("Box scores unavailable");
      else setBoxes(loaded);
    }, () => { if (!cancelled) setError("Box scores unavailable"); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!expanded || !allMonths?.length) return;
    const hit = peekMonthly(season, allMonths, lga);
    if (hit) { setMonthly(hit); return; }
    let cancelled = false;
    setMonthly(null);
    seasonMonthly(season, allMonths, lga, (p) => { if (!cancelled) setSeasonProgress(p); })
      .then((m) => { if (!cancelled) setMonthly(m); });
    return () => { cancelled = true; };
  }, [expanded, allMonths, season, lga]);

  const openRow = (name) => {
    setExpanded(name);
    setViewKey(null);
    setDisplay(DEFAULT_DISPLAY);
  };

  // Another month of the open player's season, once the season is loaded:
  // { month, p } with that month's row, or null to read this month.
  const viewed = (name) => {
    if (!viewKey || !monthly) return null;
    if (name === recentName && recent) {
      const bar = recent.bars.find((b) => b.key === viewKey);
      return bar?.games.length ? { month: { key: bar.key, label: bar.title }, title: bar.title, gp: bar.games.length, p: gamesCard(bar.games) } : null;
    }
    const m = allMonths.find((x) => x.key === viewKey);
    const mBoxes = m && peekBoxes(season, m);
    const p = mBoxes && monthRows(season, m, mBoxes, lga).find((r) => r.name === name);
    return p ? { month: m, p } : null;
  };

  // `category` is the breakdown row tapped below the chart (a group such as
  // "Scoring" or one of its categories): the bars then read that category's
  // VA per game in each month instead of the total, scored off the months'
  // own tables (already loaded, since the season chart is built from them).
  const monthChart = (name, other) => (color, category) => {
    if (!monthly) {
      const note = seasonProgress ? `Loading the season… ${seasonProgress.done} of ${seasonProgress.total} months` : "Loading the season…";
      return <MonthlyVAChart months={[]} note={note} />;
    }
    const series = monthly.byName.get(name) || monthly.months.map(() => null);
    const catVapg = (i) => {
      const m = allMonths[i];
      const mBoxes = m && peekBoxes(season, m);
      const r = mBoxes && monthRows(season, m, mBoxes, lga).find((x) => x.name === name);
      if (!r) return null;
      const v = catVATotal(r, lga, category) / (r.gp || 1);
      return Number.isFinite(v) ? v : null;
    };
    if (name === recentName && recent) return recentChart(other)(color, category);
    const currentKey = other ? other.month.key : month.key;
    return (
      <>
        {other && (
          <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-widest text-stone-700">
            <span className="italic">{other.month.label} {other.month.key.slice(0, 4)}</span>
            <button
              onClick={() => setViewKey(null)}
              className="normal-case tracking-normal font-normal text-stone-400 hover:text-stone-700"
            >
              ← {month.label.slice(0, 3)} {year}
            </button>
          </div>
        )}
        <MonthlyVAChart
          color={color}
          label={category ? `${category} VA / Game by Month` : undefined}
          months={monthly.months.map((m, i) => ({
            key: m.key,
            label: m.label,
            year: m.year,
            vapg: series[i] ? (category ? catVapg(i) : series[i].vapg) : null,
            gp: series[i]?.gp ?? 0,
            current: m.key === currentKey,
            home: m.key === month.key,
          }))}
          onSelect={(i) => {
            const key = monthly.months[i].key;
            setViewKey(key === month.key ? null : key);
          }}
        />
      </>
    );
  };

  // A run of games (recentGames' entries, null for the line's gap) as an
  // open row's card: the games' totals, with the line, each game's own
  // stats and its date for the chart's drill-in.
  const gamesCard = (line) => {
    const played = line.filter(Boolean);
    const last = played[played.length - 1].snap;
    const p = aggregateSnapshots({ name: last.name, team: last.team }, played.map((g) => g.snap));
    return {
      ...p,
      vapg: p.va / (p.gp || 1),
      games: line.map((g) => (g ? g.va : null)),
      byGame: line.map((g) => (g ? g.snap : null)),
      gameContext: line.map((g) => (g ? g.ctx : null)),
    };
  };
  const recentLabel = (n) => `Last ${n} Game${n === 1 ? "" : "s"}`;

  // The recent row's chart: his season by month, each bar darkened by the
  // share of that month's games inside the last 10/15/20 (all of December,
  // the right third of November). A month's bar drills into that month, and
  // while one is open only it is dark.
  const recentChart = (other) => (color, category) => {
    const isCurrent = (b) => !!other && b.key === other.month.key;
    const vapg = (games) => {
      if (!games.length) return null;
      const agg = aggregateSnapshots(games[0].snap, games.map((g) => g.snap));
      const v = (category ? catVATotal(agg, lga, category) : agg.va) / (agg.gp || 1);
      return Number.isFinite(v) ? v : null;
    };
    return (
      <>
        {other && (
          <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-widest text-stone-700">
            <span className="italic">{other.title}<span className="normal-case tracking-normal font-normal text-stone-400"> · {other.gp} game{other.gp === 1 ? "" : "s"}</span></span>
            <button
              onClick={() => setViewKey(null)}
              className="normal-case tracking-normal font-normal text-stone-400 hover:text-stone-700"
            >
              ← {recentLabel(recent.recent.length)}
            </button>
          </div>
        )}
        <MonthlyVAChart
          color={color}
          label={category ? `${category} VA / Game by Month` : undefined}
          months={recent.bars.map((b) => ({
            key: b.key,
            label: b.label,
            year: b.year,
            vapg: vapg(b.games),
            gp: b.games.length,
            current: isCurrent(b),
            share: !other && b.games.length
              ? recent.recent.filter((g) => g.date.startsWith(b.key)).length / b.games.length
              : 0,
          }))}
          onSelect={(i) => {
            setViewKey(recent.bars[i].key);
          }}
        />
      </>
    );
  };

  // Season totals for the breakdown's season-average reference marks.
  useEffect(() => {
    if (!open || rsLookup || !season) return;
    let cancelled = false;
    fetchBakedJson(`/api/regular-season?season=${season}`)
      .then((d) => {
        if (cancelled || !Array.isArray(d?.players)) return;
        const byName = {}, byNorm = {};
        for (const p of d.players) {
          if (!p.name) continue;
          if (!byName[p.name]) byName[p.name] = p;
          const n = normalizeName(p.name);
          if (n && !byNorm[n]) byNorm[n] = p;
        }
        setRsLookup({ byName, byNorm });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, season, rsLookup]);

  const rows = useMemo(() => (boxes ? monthRows(season, month, boxes, lga) : null), [boxes, lga, season, month]);
  // Half the most games played by anyone in view — the team's players under a
  // team filter, so a team with one game this month isn't cut to nothing.
  const qualifier = useMemo(() => {
    const pool = rows ? rows.filter((r) => !team || r.team === team) : [];
    return pool.length ? Math.ceil(Math.max(...pool.map((r) => r.gp)) / 2) : null;
  }, [rows, team]);
  // A ≥1 game cut is no cut: open unfiltered then.
  const min = minGames === undefined ? (qualifier > 1 ? qualifier : null) : minGames;
  const filtered = rows ? rows.filter((r) => (!min || r.gp >= min) && (!team || r.team === team)) : [];
  const visible = showAll ? filtered : filtered.slice(0, 10);

  const rootRef = useRef(null);
  const scrollTo = useRef(null);
  useEffect(() => {
    if (!focusName) return;
    if (error) { onFocusHandled?.(); return; }
    // A jump to a player opens the board if it's collapsed, which loads it.
    if (!rows) { setOpen(true); return; }
    const key = normalizeName(focusName);
    const hit = rows.find((r) => normalizeName(r.name) === key && (!team || r.team === team));
    if (hit) {
      // Shown whatever the table's cut: under the games qualifier, or past the top ten.
      const shown = hit.gp >= (min || 0);
      if (!shown) setMinGames(null);
      const place = rows.filter((r) => (!shown || !min || r.gp >= min) && (!team || r.team === team)).indexOf(hit);
      if (place >= 10) setShowAll(true);
      setOpen(true);
      openRow(hit.name);
      // The card's category comes along: its row picked, the chart reading
      // it game by game. A section (Scoring) is a Basic row, a single stat
      // (3-Pointers) a By Category one.
      if (focusCat) setDisplay(VA_GROUPS.some((g) => g.key === focusCat) ? { ...DEFAULT_DISPLAY, view: "basic", category: focusCat } : { ...DEFAULT_DISPLAY, view: "detail", category: focusCat });
      scrollTo.current = hit.name;
    }
    onFocusHandled?.();
  }, [focusName, rows, error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!expanded || scrollTo.current !== expanded) return;
    scrollTo.current = null;
    requestAnimationFrame(() => rootRef.current?.querySelector(`[data-avg-row="${CSS.escape(expanded)}"]`)?.scrollIntoView({ behavior: scrollBehavior(), block: "start" }));
  }, [expanded]);
  const maxAbs = Math.max(...visible.map((r) => Math.abs(r.vapg)), 0.5);

  return (
    <div ref={rootRef} className="mb-3 border border-stone-300 bg-white">
      <div className="flex items-center gap-1.5 pr-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex-1 min-w-0 px-2 py-1.5 text-[10px] uppercase tracking-widest text-stone-600 font-semibold flex items-center gap-1 text-left"
        >
          <span className="text-stone-400">{open ? "▾" : "▸"}</span>
          {month.label} {year} Averages
        </button>
        {open && rows && (min ? (
          <button
            onClick={() => setMinGames(null)}
            className="normal-case tracking-normal text-[10px] font-semibold px-1.5 py-0.5 border inline-flex items-center gap-1 bg-stone-100 text-stone-700 border-stone-300"
            aria-label="Clear the minimum-games filter"
          >
            ≥{min} games <span className="text-stone-400">×</span>
          </button>
        ) : qualifier > 1 && (
          <button
            onClick={() => setMinGames(qualifier)}
            className="normal-case tracking-normal text-[10px] px-1.5 py-0.5 border bg-white text-stone-500 border-stone-300"
          >
            Qualify ≥{qualifier} games
          </button>
        ))}
      </div>
      {open && (
        <div className="px-2 pb-2">
          {!rows && !error && (
            // As tall as the top ten it gives way to, so the games below (and
            // a jump that just scrolled to one) don't move when it loads.
            <div className="min-h-[392px] flex items-center justify-center text-[10px] text-stone-500 italic text-center">
              {progress?.total ? `Loading box scores… ${progress.done} of ${progress.total}` : "Loading box scores…"}
            </div>
          )}
          {error && <div className="py-2 text-[10px] text-red-600 text-center">{error}</div>}
          {rows && (
            <div>
              <div className="py-1">
                <span className="text-[9px] text-stone-400 italic">
                  {boxes.length < month.games.length ? `${boxes.length} of ${month.games.length} games loaded` : `${month.games.length} games`}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[9px] uppercase tracking-wider text-stone-400 py-1 border-b border-stone-200">
                <span className="w-5 text-right">#</span>
                {/* Under a team filter every row is that team, and the chip
                    in the month heading clears it: the column only takes room. */}
                {!team && <span className="w-10">Team</span>}
                {arm.header("flex-1")}
                <span className="w-5 text-right">G</span>
                <span className="hidden sm:block w-8 text-right">MPG</span>
                {/* Wider than a phone, the rest of Season Leaders' line:
                    efficiency, steals and blocks per game. */}
                <span className="w-8 text-right">PPG</span>
                <span className="hidden sm:block w-9 text-right">EFF</span>
                <span className="w-7 text-right">RPG</span>
                <span className="w-7 text-right">APG</span>
                <span className="hidden sm:block w-7 text-right">SPG</span>
                <span className="hidden sm:block w-7 text-right">BPG</span>
                <span className="hidden sm:block w-12 text-right">TOT VA</span>
                <span className="w-9 text-right">VA/G</span>
              </div>
              {visible.map((p, i) => {
                const tc = teamColor(p.team);
                const isOpen = expanded === p.name;
                const barColor = p.vapg >= 0 ? withAlpha(tc, 0.16) : withAlpha("#dc2626", 0.10);
                const toggle = arm.rowClick({ name: p.name, slug: p.slug || null, season, scope: "regular" }, () => openRow(isOpen ? null : p.name));
                const other = isOpen ? viewed(p.name) : null;
                // His recent games, once the season they span is in.
                const isRecent = isOpen && p.name === recentName;
                const recentCard = isRecent && recent ? gamesCard(recent.line) : null;
                const recentHead = recentCard && gamesCard(recent.recent);
                const shown = other ? other.p : recentHead ? { ...recentHead, games: recentCard.games, byGame: recentCard.byGame, gameContext: recentCard.gameContext } : p;
                const cardMonth = other ? other.month : month;
                return (
                  <div key={p.name} data-avg-row={p.name} className="border-b border-stone-100 last:border-0">
                    <div className="relative overflow-hidden">
                      <div
                        className="absolute inset-y-0 left-0 pointer-events-none"
                        style={{ width: `${(Math.abs(p.vapg) / maxAbs) * 100}%`, backgroundColor: barColor }}
                        aria-hidden
                      />
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={toggle}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggle();
                          }
                        }}
                        className={`relative w-full flex items-center gap-2 text-[10px] py-1 text-left cursor-pointer ${isOpen ? "bg-stone-100/60" : ""}`}
                      >
                        <span className="w-5 text-right tabular-nums text-stone-400">{i + 1}</span>
                        {!team && <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onTeam?.(team === p.team ? null : p.team);
                          }}
                          style={{ backgroundColor: withAlpha(tc, 0.14), color: teamInk(p.team), borderColor: withAlpha(tc, 0.4) }}
                          className="w-10 text-[9px] font-bold uppercase tracking-wider px-1 py-0.5 text-center border"
                          aria-label={team === p.team ? "Show every team" : `Show only ${p.team}`}
                        >{p.team}</button>}
                        <span className="flex-1 truncate text-stone-800">
                          <span className="text-stone-400 mr-1">{isOpen ? "▾" : "▸"}</span>
                          <span className={arm.nameClass({ name: p.name, slug: p.slug || null })}>{p.name}</span>
                        </span>
                        <span className="w-5 text-right tabular-nums text-stone-500">{p.gp}</span>
                        <span className="hidden sm:block w-8 text-right tabular-nums text-stone-600">{fmtNum(p.mpg, 1)}</span>
                        <span className="w-8 text-right tabular-nums text-stone-700">{fmtNum(p.ppg, 1)}</span>
                        <span className={`hidden sm:block w-9 text-right tabular-nums ${p.eff < 0 ? "text-red-600" : "text-stone-600"}`}>{fmtNum(p.eff / p.gp, 1)}</span>
                        <span className="w-7 text-right tabular-nums text-stone-600">{fmtNum(p.rpg, 1)}</span>
                        <span className="w-7 text-right tabular-nums text-stone-600">{fmtNum(p.apg, 1)}</span>
                        <span className="hidden sm:block w-7 text-right tabular-nums text-stone-600">{fmtNum(p.stl / p.gp, 1)}</span>
                        <span className="hidden sm:block w-7 text-right tabular-nums text-stone-600">{fmtNum(p.blk / p.gp, 1)}</span>
                        <span className={`hidden sm:block w-12 text-right tabular-nums ${p.va < 0 ? "text-red-600" : "text-stone-600"}`}>{fmtNum(p.va, 1)}</span>
                        <span className={`w-9 text-right tabular-nums font-bold ${p.vapg < 0 ? "text-red-600" : "text-stone-900"}`}>{fmtNum(p.vapg, 2)}</span>
                      </div>
                    </div>
                    {isRecent && !monthly && (
                      <div className="px-2 py-3 border-t border-stone-200">{monthChart(p.name, null)()}</div>
                    )}
                    {isOpen && !(isRecent && !monthly) && (
                      <VABreakdown
                        key={other ? other.month.key : recentCard ? `recent-${recentCount}` : month.key}
                        p={shown}
                        lga={lga}
                        teams={{}}
                        rate
                        season={season}
                        defScope="rs"
                        gameSeries={shown.games}
                        byGame={shown.byGame}
                        gameContext={shown.gameContext}
                        breakdownTitle={recentCard && !other
                          ? (
                            // One tappable label that names the games and counts
                            // them out of his season ("Last 10 of 23"); a tap
                            // steps 10 → 15 → 20. Plain text when there is
                            // nothing to step to.
                            nextCount === recentCount ? (
                              <span className="text-[11px] text-stone-700">
                                <span className="font-bold">Last {recent.recent.length}</span>
                                <span className="font-normal text-stone-400"> of {recent.total}</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); cycleRecent(); }}
                                aria-label={`${recentLabel(recent.recent.length)} of ${recent.total}. Tap for more or fewer games`}
                                className="select-none text-[11px] uppercase tracking-widest text-stone-700 hover:text-stone-900"
                              >
                                <span className="font-bold">Last {recent.recent.length}</span>
                                <span className="font-normal text-stone-400"> of {recent.total}</span>
                              </button>
                            )
                          )
                          : other?.title ? `${other.title} Breakdown`
                          : `${cardMonth.label} ${cardMonth.key.slice(0, 4)} Breakdown`}
                        leadChart={monthChart(p.name, other)}
                        display={display}
                        onDisplayChange={setDisplay}
                        useTeamColor
                        regularSeasonTotals={rsLookup ? (rsLookup.byName[p.name] || rsLookup.byNorm[normalizeName(p.name)] || null) : null}
                        onPrev={i > 0 ? () => openRow(visible[i - 1].name) : undefined}
                        onNext={i < visible.length - 1 ? () => openRow(visible[i + 1].name) : undefined}
                        onOpenGame={onOpenGame ? (ctx) => onOpenGame({ date: ctx.date, team: ctx.team, name: p.name }) : null}
                        monthMarks={recentCard && !other ? monthMarks(recent.line) : null}
                        hideGamesTile={!!recentCard && !other}
                      />
                    )}
                  </div>
                );
              })}
              {filtered.length > 10 && (
                <button
                  onClick={() => setShowAll((s) => !s)}
                  className="w-full mt-1 py-1.5 text-[10px] uppercase tracking-widest text-stone-500 border border-stone-200 hover:bg-stone-50"
                >
                  {showAll ? "Show top 10" : `Show all (${filtered.length})`}
                </button>
              )}
              <div className="text-[9px] text-stone-400 mt-1.5 text-center italic">{team
                ? "Sorted by Value Added per game · tap a row for VA breakdown"
                : "Sorted by Value Added per game · tap a row for VA breakdown, a team to filter"}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
