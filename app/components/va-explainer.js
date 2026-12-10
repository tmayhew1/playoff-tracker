"use client";

import { useEffect, useMemo, useState } from "react";
import {
  LEAGUE_AVERAGES, assistPrice, baselinePts, possUsed, reboundGamma, valueAddByCategory,
} from "../scoring";
import { fetchBakedJson } from "../lib/fetch-cache";
import { fmtNum, normalizeName } from "../lib/format";
import { useIndexWithLiveLines } from "../lib/season-so-far";
import { useVAMode } from "../lib/va-mode";


// "How Value Added is Calculated", the top of the Advanced settings panel: a
// one-paragraph summary, and behind "Learn more" the ten categories and a
// worked example — any player-season's regular-season VA, stat by stat.
//
// Every league number is drawn in LEAGUE (the amber of "league rate" in the
// formula line), so a reader can tell at a glance which figures are the
// league's and which are the player's.
//
// Type follows the app's newspaper faces (app/layout.js): headings use
// .subhead, prose is serif by default, numbers and labels stay in the sans.

const LEAGUE_CLS = "text-amber-700 font-semibold";

// A league figure.
const L = ({ children }) => <span className={LEAGUE_CLS}>{children}</span>;
// A player figure.
const P = ({ children }) => <span className="text-stone-900 font-semibold">{children}</span>;

const f = (v, d) => (Number.isFinite(v) ? fmtNum(v, d) : "—");
const pct = (v) => `${f(v * 100, 1)}%`;
const signed = (v, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtNum(Math.abs(v), d)}`;

// The latest season with a baked baseline — the one the summary list quotes.
const LATEST = Object.keys(LEAGUE_AVERAGES).filter((s) => LEAGUE_AVERAGES[s]?.laPTSperM > 0).sort().pop();


function CategoryList({ lga, season }) {
  const groups = [
    {
      title: "Scoring",
      items: [
        ["Scoring volume", <>Points per minute above the league&apos;s typical <L>{f(lga.laPTSperM, 3)}</L>, times minutes.</>],
        ["3-pointers", <>3PT% above the league&apos;s <L>{pct(lga.la3P)}</L>, times attempts, at 3 points each.</>],
        ["2-pointers", <>2PT% above the league&apos;s <L>{pct(lga.la2P)}</L>, times attempts, at 2 points each.</>],
        ["Free throws", <>FT% above the league&apos;s <L>{pct(lga.laFT)}</L>, times attempts.</>],
      ],
    },
    {
      title: "Playmaking & defense",
      items: [
        ["Assists", <>Assists per minute above the league&apos;s <L>{f(lga.laASTperM, 3)}</L>, each worth the <L>{f(assistPrice(lga), 2)}</L> points the pass added to the basket.</>],
        ["Steals", <>Steals per minute above the league&apos;s <L>{f(lga.laSTLperM, 3)}</L>, each worth a possession (<L>{f(lga.laPTSperPoss, 2)}</L> pts).</>],
        ["Blocks", <>Blocks per minute above the league&apos;s <L>{f(lga.laBLKperM, 3)}</L>, worth a possession when the defense secures the miss (<L>{pct(lga.laDRBrate)}</L> of the time).</>],
        ["Turnovers", <>Turnovers per minute above the league&apos;s <L>{f(lga.laTOVperM, 3)}</L>, each costing a possession (<L>{f(lga.laPTSperPoss, 2)}</L> pts).</>],
      ],
    },
    {
      title: "Rebounding",
      items: [
        ["Def. rebounds", <>Boards per minute above the league&apos;s <L>{f(lga.laDRBperM, 3)}</L>, worth the possession they end, and more for a player who grabs a big share of them.</>],
        ["Off. rebounds", <>Boards per minute above the league&apos;s <L>{f(lga.laORBperM, 3)}</L>, worth the extra possession they create.</>],
      ],
    },
  ];
  return (
    <>
      <div className="text-[10px] text-stone-500 mb-2">League figures are from the {season} regular season.</div>
      {groups.map((g) => (
        <div key={g.title} className="mb-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-stone-500 mb-1">{g.title}</div>
          {g.items.map(([label, desc]) => (
            <div key={label} className="py-1 border-b border-stone-100 last:border-b-0">
              <div className="text-xs font-semibold text-stone-700">{label}</div>
              <p className="text-xs text-stone-600 leading-snug">{desc}</p>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}


// One player-season's VA, category by category, with the arithmetic shown.
// The values come from valueAddByCategory — the same function every board
// uses — so the total is the leaderboard's number, not a re-derivation of it.
function workedLines(r, lga) {
  const mp = r.mp;
  const cat = valueAddByCategory(r, lga);
  const twoPm = r.fgm - r.tpm, twoPa = r.fga - r.tpa;
  const pi = lga.laPTSperPoss;
  const rate = (n) => n / mp;
  const usg = !!lga.usgModel;
  const gD = reboundGamma(r.drb, mp, lga, lga.laDRBrate);
  const gO = reboundGamma(r.orb, mp, lga, lga.laORBrate);
  const shot = (made, att, la, mult) => (
    <>(<P>{att > 0 ? pct(made / att) : "—"}</P> − <L>{pct(la)}</L>) × <P>{fmtNum(att)}</P> att{mult > 1 && <> × {mult} pts</>}</>
  );
  const perMin = (n, la) => <>(<P>{f(rate(n), 3)}</P> − <L>{f(la, 3)}</L>) × <P>{f(mp, 1)}</P> min</>;

  return [
    {
      key: "Points", label: "Scoring volume", stat: <>{fmtNum(r.pts)} PTS in {f(mp, 1)} min</>,
      calc: usg
        ? <><P>{fmtNum(r.pts)}</P> PTS − <L>{f(baselinePts(r, lga), 1)}</L> expected for his minutes and <P>{f(possUsed(r), 1)}</P> possessions used</>
        : <>{perMin(r.pts, lga.laPTSperM)}</>,
      note: usg ? "Usage-adjusted scoring is on, so the expected points count the shots and free throws he took as well as his minutes." : null,
    },
    { key: "3-Pointers", label: "3-pointers", stat: <>{fmtNum(r.tpm)}/{fmtNum(r.tpa)} 3PT</>, calc: shot(r.tpm, r.tpa, lga.la3P, 3) },
    { key: "2-Pointers", label: "2-pointers", stat: <>{fmtNum(twoPm)}/{fmtNum(twoPa)} 2PT</>, calc: shot(twoPm, twoPa, lga.la2P, 2) },
    { key: "Free Throws", label: "Free throws", stat: <>{fmtNum(r.ftm)}/{fmtNum(r.fta)} FT</>, calc: shot(r.ftm, r.fta, lga.laFT, 1) },
    {
      key: "Assists", label: "Assists", stat: <>{fmtNum(r.ast)} AST</>,
      calc: <>{perMin(r.ast, lga.laASTperM)} × <L>{f(assistPrice(lga), 3)}</L> pts</>,
    },
    { key: "Steals", label: "Steals", stat: <>{fmtNum(r.stl)} STL</>, calc: <>{perMin(r.stl, lga.laSTLperM)} × <L>{f(pi, 3)}</L> pts</> },
    {
      key: "Blocks", label: "Blocks", stat: <>{fmtNum(r.blk)} BLK</>,
      calc: <>{perMin(r.blk, lga.laBLKperM)} × <L>{f(pi, 3)}</L> pts × <L>{f(lga.laDRBrate, 3)}</L></>,
      note: "The last number is how often the defense recovers a missed shot.",
    },
    { key: "Turnovers", label: "Turnovers", stat: <>{fmtNum(r.tov)} TOV</>, calc: <>−{perMin(r.tov, lga.laTOVperM)} × <L>{f(pi, 3)}</L> pts</> },
    {
      key: "D Rebounds", label: "Def. rebounds", stat: <>{fmtNum(r.drb)} DRB</>,
      calc: <>{perMin(r.drb, lga.laDRBperM)} × <P>{f(gD, 2)}</P> × <L>{f(pi, 3)}</L> pts × <L>{f(lga.laORBrate, 3)}</L></>,
      note: <>{f(gD, 2)} is his rebound credit: the bigger his share of the available boards, the more each one is worth. The last number is how often the other team would have kept the ball.</>,
    },
    {
      key: "O Rebounds", label: "Off. rebounds", stat: <>{fmtNum(r.orb)} ORB</>,
      calc: <>{perMin(r.orb, lga.laORBperM)} × <P>{f(gO, 2)}</P> × <L>{f(pi, 3)}</L> pts × <L>{f(lga.laDRBrate, 3)}</L></>,
      note: <>{f(gO, 2)} is his rebound credit. The last number is how often the defense would have had the board.</>,
    },
  ].map((l) => ({ ...l, value: cat[l.key] }));
}


function WorkedExample() {
  const { lgaFor, usgAdj, metric } = useVAMode();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState("");
  const [slug, setSlug] = useState(null);
  const [season, setSeason] = useState(null);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    let ok = true;
    fetchBakedJson("/api/players?scope=regular")
      .then((d) => { if (ok) setData({ players: d.players || [], inSeason: d.inSeason || null }); })
      .catch((e) => { if (ok) setError(e.message || "Load failed"); });
    return () => { ok = false; };
  }, []);
  // The season in progress picks up the games since the index was baked, the
  // same way the boards do, so the total here matches theirs.
  const players = useIndexWithLiveLines(data?.players || null, data?.inSeason || null);

  const matches = useMemo(() => {
    const q = normalizeName(query.trim());
    if (!players || q.length < 2) return [];
    return players.filter((p) => normalizeName(p.name).includes(q)).slice(0, 6);
  }, [players, query]);

  const player = useMemo(() => players?.find((p) => p.slug === slug) || null, [players, slug]);
  const seasons = useMemo(() => (player ? [...new Set(player.seasons.map((s) => s.season))].sort().reverse() : []), [player]);
  const row = player?.seasons.find((s) => s.season === season) || null;
  const lga = row ? lgaFor(row.season, "rs") : null;
  const lines = useMemo(() => (row && lga?.laPTSperM > 0 && row.mp > 0 ? workedLines(row, lga) : null), [row, lga]);
  const total = lines ? lines.reduce((t, l) => t + l.value, 0) : 0;

  const pick = (p) => {
    setSlug(p.slug);
    setQuery(p.name);
    setFocused(false);
    const ss = [...new Set(p.seasons.map((s) => s.season))].sort();
    setSeason(ss[ss.length - 1] || null);
  };
  const tryLuka = () => {
    const p = players?.find((x) => x.slug === "doncilu01");
    if (p) pick(p);
  };

  return (
    <div className="mt-4 pt-3 border-t border-stone-200">
      <h4 className="subhead mb-1">See it for a player</h4>
      <p className="text-xs text-stone-600 leading-snug mb-2">
        Pick a player and season to see every category of his regular-season VA worked out.
      </p>
      {error ? (
        <div className="text-xs text-red-600">Couldn&apos;t load players: {error}</div>
      ) : (
        <div className="flex gap-1.5">
          <div className="relative flex-1 min-w-0">
            <input
              type="text"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setFocused(true); }}
              onFocus={() => setFocused(true)}
              onBlur={() => setTimeout(() => setFocused(false), 150)}
              placeholder={players ? "Player, e.g. Luka Doncic" : "Loading players…"}
              disabled={!players}
              aria-label="Player"
              className="w-full text-sm bg-white border border-stone-300 px-2 py-1.5 text-stone-900"
            />
            {focused && matches.length > 0 && (
              <ul className="absolute z-10 left-0 right-0 mt-0.5 bg-white border border-stone-300 shadow-sm max-h-60 overflow-y-auto">
                {matches.map((p) => (
                  <li key={p.slug || p.name}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(p)}
                      className="w-full text-left px-2 py-1.5 text-sm hover:bg-stone-100 flex justify-between gap-2"
                    >
                      <span className="truncate">{p.name}</span>
                      <span className="text-[10px] text-stone-400 shrink-0">{p.teams?.slice(0, 3).join(" / ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <select
            value={season || ""}
            onChange={(e) => setSeason(e.target.value)}
            disabled={!player}
            aria-label="Season"
            className="text-sm bg-white border border-stone-300 px-1.5 py-1.5 text-stone-900 disabled:text-stone-400"
          >
            {!player && <option value="">Season</option>}
            {seasons.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      )}
      {!player && players && (
        <button type="button" onClick={tryLuka} className="mt-1.5 text-xs text-amber-700 underline underline-offset-2">
          Try Luka Doncic
        </button>
      )}

      {row && !lines && (
        <div className="mt-3 text-xs text-stone-500 italic">No league baseline for {row.season}, so it can&apos;t be worked out here.</div>
      )}
      {row && lines && (
        <div className="mt-3">
          <div className="text-xs text-stone-500 mb-1.5">
            <span className="font-semibold text-stone-800">{player.name}</span>, {row.season} {row.team}: {row.gp} games, {f(row.mp, 1)} min
            {row.partial && <span className="italic"> (season so far)</span>}
          </div>
          <div className="divide-y divide-stone-100 border-y border-stone-200">
            {lines.map((l) => (
              <div key={l.key} className="py-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-stone-700">{l.label} <span className="font-normal text-stone-500 ml-1">{l.stat}</span></span>
                  <span className={`text-xs font-bold tabular-nums shrink-0 ${l.value < 0 ? "text-red-600" : "text-stone-900"}`}>{signed(l.value)}</span>
                </div>
                <div className="text-xs text-stone-500 tabular-nums leading-snug">{l.calc}</div>
                {l.note && <p className="text-[11px] text-stone-500 leading-snug mt-0.5">{l.note}</p>}
              </div>
            ))}
          </div>
          <div className="mt-2 p-2 bg-stone-900 text-white flex items-baseline justify-between gap-2">
            <span className="font-serif text-sm font-semibold">VA is the sum of all ten</span>
            <span className="text-sm font-bold tabular-nums">
              {signed(total)}
              <span className="text-[10px] font-normal text-stone-300 ml-1.5">{signed(total / Math.max(1, row.gp), 2)}/G</span>
            </span>
          </div>
          <p className="text-[11px] text-stone-500 leading-snug mt-1.5">
            Figures in each line are rounded. The category values use the exact numbers, so the total matches the leaderboard.
            {usgAdj && " Usage-adjusted scoring is on, so the scoring line uses its baseline."}
            {metric === "vaPlus" && " VA+ adds his defensive value on top of this total."}
          </p>
        </div>
      )}
    </div>
  );
}


export function VAExplainer() {
  const [open, setOpen] = useState(false);
  const lga = LEAGUE_AVERAGES[LATEST];
  return (
    <section className="p-3 bg-white border border-stone-300">
      <h3 className="subhead mb-2">How Value Added is calculated</h3>
      <p className="text-sm text-stone-700 leading-relaxed">
        Value Added (VA) is how many points a player added above what a typical NBA player would produce in the
        same minutes and shot attempts. Ten box-score stats are each compared with the league&apos;s rate and
        turned into points, and the ten add up to VA.{" "}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="font-sans text-xs font-semibold text-amber-700 whitespace-nowrap"
        >{open ? "Show less ↑" : "Learn more →"}</button>
      </p>

      {open && (
        <div className="mt-3">
          <div className="font-serif p-2 mb-3 bg-stone-50 border border-stone-200 rounded text-center text-sm text-stone-700">
            ( player rate − <span className={LEAGUE_CLS}>league rate</span> ) × opportunity × point value
          </div>
          <CategoryList lga={lga} season={LATEST} />
          <div className="font-serif p-2 bg-stone-900 text-white text-center text-sm font-semibold">
            VA is the sum of all ten
          </div>
          <p className="text-xs text-stone-600 leading-relaxed mt-2">
            Each league rate is that season&apos;s typical minute: half of all minutes are played above it and half
            below, so a few stars can&apos;t pull it up. Zero means typical production for the minutes played, and a
            negative VA means below it. The full formulas are on the Info tab.
          </p>
          <WorkedExample />
        </div>
      )}
    </section>
  );
}
