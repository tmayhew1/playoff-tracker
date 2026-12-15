"use client";

import React, { useState, useMemo, useEffect, useId, useLayoutEffect, useRef } from "react";
import { ZONES, valueAddByCategory, lgaForSeason, zoneShotValue, hasZoneData, zoneGames, zoneMinutes } from "../scoring";
import { PerGameToggle, comparePlayerKey } from "./compare";
import { DEF_TEAM_NOTE_W, defVAInfo, teamLineNote } from "../lib/defense";
import { GOLD, GOLD_BG, compName, fmtG, fmtNum, seasonTag, shortName, teamColor, teamInk, withAlpha } from "../lib/format";
import { useGatedGo } from "../lib/gated-go";
import { PlayerHeader, usePlayerNav } from "../lib/player-nav";
import { useGamesNav } from "../lib/games-nav";
import { handOffCard } from "../lib/card-handoff";
import { CAT_COUNTING, CAT_SHOOTING, CAT_SHORT, SHOT_ATT_PER_G, VA_GROUP_BY_KEY, catRateLabel, catVATotal, samePlayer } from "../lib/va";
import { useLgaFor } from "../lib/va-mode";
import { ROLE_LABEL, classifyRole, playerRole, seasonBaseline } from "../lib/role-model";
import { Render } from "./ui/render";


// CategoryContext: the drill-down under one VA category — the league-context
// scatter/dot plot, shot-distance bars and the category's raw stat lines.
// Split out of va-breakdown.js, which renders it inside both breakdowns.


// Shot-distance range per zone key ("z03" -> "0-3 ft"), so the shot-distance
// bars can print the actual range under their nickname ("Rim", "Float", …)
// without restating the boundaries ZONES already owns.
const ZONE_DIST = Object.fromEntries(ZONES.map((z) => [z.key, z.label]));

// A bar's value added per game. A segment says how when its G isn't the
// row's: a 2-point distance divides by the games its zones cover (`games`,
// scoring.js::zoneGames — fewer than G on a row tonight's games have moved),
// and Impact sums each of its six distances' own (`perG`).
// A popup centered under its anchor, nudged sideways only as far as it takes
// to stay inside `boundsRef` — so it sits as centered as the card allows.
function ClampedPopup({ boundsRef, className = "", children }) {
  const ref = useRef(null);
  const [dx, setDx] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current, box = boundsRef.current;
    if (!el || !box) return;
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    const base = r.left - dx; // position with no nudge applied
    const lo = b.left - base, hi = b.right - (base + r.width);
    const next = lo > 0 ? lo : hi < 0 ? hi : 0;
    if (Math.abs(next - dx) > 0.5) setDx(next);
  });
  return (
    <div ref={ref} className={`absolute left-1/2 ${className}`} style={{ transform: `translateX(calc(-50% + ${dx}px))` }}>
      {children}
    </div>
  );
}

function segPerGame(seg, r, lx, s) {
  if (seg.perG) return seg.perG(r, lx, s);
  return seg.val(r, lx, s) / ((seg.games ? seg.games(r) : r.gp) || 1);
}

// Short label printed under a category's bar in the split row below a Basic
// group's rankings ("Assists" -> AST). Box-score tags rather than CAT_SHORT's
// prose so the bars read like a stat line.
// Which of a two-stat group's components goes on which axis of its scatter,
// as [x, y]. Assists is the headline stat of the pair it belongs to, so it
// takes the vertical; the others follow the order they're listed in.
const SCATTER_AXES = {
  "Passing": ["Turnovers", "Assists"],
  "Rebounding": ["D Rebounds", "O Rebounds"],
  "Defense": ["Blocks", "Steals"],
};

// Fine-print phrasing under the context card's ranking: what the value added
// comes from, and which pool it ranks against.
const VA_SOURCE = {
  "Defense": "on defense", "Rebounding": "on the boards",
  "Passing": "via playmaking", "Scoring": "via scoring",
  "Points": "via scoring volume", "2-Pointers": "on 2-pointers",
  "3-Pointers": "on 3-pointers", "Free Throws": "on free throws",
  "D Rebounds": "from defensive rebounding", "O Rebounds": "from offensive rebounding",
  "D Rating": "estimated from defensive rating",
  // Shot-distance bars on the Scoring card (keyed by their bar label).
  "FT": "on free throws", "Rim": "on rim (0-3 ft) attempts",
  "Float": "on floater (3-10 ft) attempts", "Mid": "on short mid range (10-16 ft) attempts",
  "Deep Mid": "on deep mid range (16+ ft) attempts", "3PT": "on 3-pointers", "2PT": "on 2-pointers",
  // The Scoring card's two roll-up bars.
  "Eff": "based on shot value efficiency (vs. league-avg. FT, 2P, 3P)",
  "Impact": "based on shot zone efficiency (vs. league-avg. FT, 3P, and at each 2P shot distance)",
};
const vaSource = (key) => VA_SOURCE[key]
  || `from ${/^[A-Z][a-z]/.test(key) && key !== "D Rating" ? key.toLowerCase() : key}`;
// Same line on a shot-distribution disc, keyed by the disc's zone.
const SHARE_SOURCE = {
  ft: "resulting in free throws", z03: "at the rim (0-3 ft)", z310: "from 3-10 ft",
  z1016: "from 10-16 ft", z16xp: "from 16+ ft", tp: "from 3", two: "from 2",
};
// Which attempts a shooting board's floor counts, named on the fine print
// ("98+ 3PA"): keyed by shot-distance bar or by shooting category.
const ATT_NOUN = {
  ft: "FTA", z03: "rim attempts", z310: "floater attempts", z1016: "short mid range attempts",
  z16xp: "deep mid range attempts", tp: "3PA", two: "2PA",
  "3-Pointers": "3PA", "2-Pointers": "2PA", "Free Throws": "FTA",
};

const SEG_SUB = {
  "Points": "PTS", "2-Pointers": "2P", "3-Pointers": "3P", "Free Throws": "FT",
  "Assists": "AST", "Turnovers": "TOV", "D Rebounds": "DRB", "O Rebounds": "ORB",
  "Blocks": "BLK", "Steals": "STL", "D Rating": "D Rtg",
};

// Bar order for a group's split row, where it differs from the group's member
// list. Scoring's zone form runs FT · rim · float · mid · deep mid · 3PT — free
// throws first, then out to the arc. Its pre-1996-97 fallback (no shot-location
// data to split 2P by) keeps that same shape, PTS · FT · 2P · 3P, so the card
// doesn't reshuffle as the reader walks a career back across 1996-97.
const SEG_ORDER = {
  "Scoring": ["Points", "Free Throws", "2-Pointers", "3-Pointers"],
};

// Games floor on the all-time CAREERS board — enough of a career that a
// per-game figure means something, and always lowered to the viewed player's
// own career total so the board they are ranked on has their career on it.
const CAREER_GP_FLOOR = 100;

// Attempts floor on every board ranking a SHOOTING reading (3P, 2P, FT, or one
// shot distance) — season and all-time alike: at least this many attempts per
// game in the season. Shooting value scales with accuracy over attempts, so a player
// who barely takes the shot (2/2 over a season) would otherwise ride a tiny
// sample up a per-game board. A per-game rate rather than a season total so it
// holds the same bar six games into a season as at its end — a fixed total
// empties every board until players reach it. The viewed player is held exempt
// rather than lowering the floor to them, so a short sample can still see where
// it lands without opening the board to every other short sample.
//
// "Per game" means per game the SEASON has had, not per game the player
// played: the floor is the most games anyone in that season's pool logged
// (82 in a full regular season, a bit more for a mid-season trade, ~100 for a
// combined line with a deep playoff run, 6 six games into a season). Scaling by
// the player's own games let a hot 20-game stint (Marshon Brooks) clear it.
// (SHOT_ATT_PER_G lives in lib/va.js, shared with Compare's percentiles.)

// What a career row prints where a season row prints its season: "’08–’26",
// or just "’14" for a one-season career. A season missed entirely sits inside
// the span rather than breaking it — the span is the career's extent, not a
// list of the years in it.
const careerSpan = (c) => (c.first === c.last ? seasonTag(c.first) : `${seasonTag(c.first)}–${seasonTag(c.last)}`);


// Dot radius and the tap radius around a finger press, in viewBox units. The
// tap radius is generous on purpose — the cloud is dense, and catching several
// players at once is a menu, not a miss.
const DOT_R = 0.85, TAP_R = 3.4;

// Symmetric dot plot ("collapse onto one axis"). Values are binned along the
// axis and each bin's dots stack outward from the centre line in alternating
// directions — 0, +1, −1, +2, −2 … — so a column's height reads as the count at
// that value and the whole thing is a mirrored histogram. The card's own player
// takes the centre slot of his bin so he's never buried mid-stack. Stack
// spacing shrinks if the tallest column would overflow the cross-axis.
//
// `entries` are { key, v } with v the value; `selfKey` marks the card's player.
// Returns viewBox positions for a plot of value-axis length L and cross-axis
// width C, both measured from the origin corner.
function dotPlotLayout(entries, selfKey, range, L, C) {
  const span = (range[1] - range[0]) || 1;
  const bins = Math.max(12, Math.round(L / 1.9));
  const along = (v) => ((v - range[0]) / span) * L;
  const byBin = new Map();
  for (const e of entries) {
    const b = Math.max(0, Math.min(bins - 1, Math.floor(((e.v - range[0]) / span) * bins)));
    if (!byBin.has(b)) byBin.set(b, []);
    byBin.get(b).push(e);
  }
  // Spacing that keeps the tallest column inside the cross-axis, capped at a
  // dot's own diameter so a sparse plot doesn't spread into a smear. The dots
  // then size themselves to whichever gap is tighter — the space between
  // columns or between the dots stacked within one — so a dense middle stays a
  // column of dots instead of fusing into a solid bar.
  const tallest = Math.max(1, ...[...byBin.values()].map((g) => g.length));
  const spacing = Math.min(2.2, (C * 0.92) / Math.max(1, tallest));
  const r = Math.max(0.28, Math.min(DOT_R, 0.45 * Math.min(L / bins, spacing)));
  const out = [];
  for (const [b, group] of byBin) {
    // Sort so a column is built from a stable order, then float the card's own
    // player to the front — the front of the queue is the centre slot.
    const g = [...group].sort((m, n) => m.v - n.v);
    const mine = g.findIndex((e) => e.key === selfKey);
    if (mine > 0) g.unshift(g.splice(mine, 1)[0]);
    const centre = ((b + 0.5) / bins) * L;
    g.forEach((e, i) => {
      // 0, +1, −1, +2, −2 … in units of `spacing`.
      const step = Math.ceil(i / 2) * (i % 2 === 1 ? 1 : -1);
      out.push({ ...e, along: centre, cross: C / 2 + step * spacing });
    });
  }
  // `along` rides along so a caller can place a reference of its own on the
  // value axis (the team-rating line on the D Rating plot).
  return { positions: out, zero: along(0), r, along };
}


// The two-stat groups' split. By default a scatter of the two stats against
// each other — every qualified player in the season in grey, the card's player
// in black. Selecting one stat collapses the cloud onto that stat's axis as a
// symmetric dot plot; selecting a stat with no axis of its own (Defense's D
// Rating) collapses horizontally. Tapping a grey dot re-points the whole card
// at that player, and a tap that catches several raises a menu to pick from.
// See the `scatter` memo in CategoryContext for what the axes are and why.
function ScatterSplit({ scatter, segData, height, xi, yi, selIdx, selectedSeg, onSelect, onPickPlayer, sgn, name, refLine = null, quadrants = null }) {
  const { rows, me, ranges } = scatter;
  // Which players a tap landed on, and where to hang the menu.
  const [menu, setMenu] = useState(null);
  const svgRef = React.useRef(null);
  const collapsed = selIdx >= 0;
  // A collapsed plot runs along the axis the selected stat already owns, so the
  // cloud visibly falls onto it: the vertical stat collapses to a vertical dot
  // plot, the horizontal one (and the axis-less D Rating chip) to a horizontal.
  const vertical = collapsed && selIdx === yi;

  // Every dot's viewBox position, plus the value-axis zero, for whichever mode
  // is showing. Both modes produce the same shape so hit-testing, the grey
  // cloud and the black dot are all written once.
  const view = useMemo(() => {
    const clamp = (v, hi) => Math.max(0, Math.min(hi, v));
    if (collapsed) {
      const L = vertical ? height : 100, C = vertical ? 100 : height;
      const entries = [
        ...rows.map((q, i) => ({ key: i, v: q.v[selIdx], all: q.v, row: q.row })),
        { key: "self", v: me[selIdx], all: me, row: null },
      ];
      const { positions, zero, r, along } = dotPlotLayout(entries, "self", ranges[selIdx], L, C);
      const place = (p) => vertical
        ? { cx: clamp(p.cross, 100), cy: clamp(height - p.along, height) }
        : { cx: clamp(p.along, 100), cy: clamp(p.cross, height) };
      const dots = positions.map((p) => ({ ...place(p), row: p.row, v: p.all, self: p.key === "self" }));
      // A second line the caller can put anywhere on the value axis, with a
      // label hung off the plot's edge beside it (see refLine).
      const refAt = refLine ? clamp(along(refLine.v), L) : null;
      return {
        dots, r,
        self: dots.find((dt) => dt.self),
        guides: vertical
          ? [{ x1: 0, y1: height - zero, x2: 100, y2: height - zero }]
          : [{ x1: zero, y1: 0, x2: zero, y2: height }],
        // The label is centred on the line, so its own anchor is kept a little
        // off each edge — the line can sit at the extremes, the text can't
        // hang off the card.
        ref: refAt == null ? null : (vertical
          ? { line: { x1: 0, y1: height - refAt, x2: 100, y2: height - refAt }, left: 0, top: ((height - refAt) / height) * 100, vertical: true }
          : { line: { x1: refAt, y1: 0, x2: refAt, y2: height }, left: Math.max(8, Math.min(92, refAt)), top: 0, vertical: false }),
      };
    }
    const pos = (i, v) => ((v - ranges[i][0]) / ((ranges[i][1] - ranges[i][0]) || 1));
    const place = (v) => ({ cx: clamp(pos(xi, v[xi]) * 100, 100), cy: clamp(height - pos(yi, v[yi]) * height, height) });
    const dots = rows.map((q) => ({ ...place(q.v), row: q.row, v: q.v, self: false }));
    const self = { ...place(me), row: null, v: me, self: true };
    return {
      dots: [...dots, self],
      self,
      r: DOT_R,
      // The reference is a point on ONE stat's axis, so it only means something
      // once the plot has collapsed onto that stat.
      ref: null,
      guides: [
        { x1: clamp(pos(xi, 0) * 100, 100), y1: 0, x2: clamp(pos(xi, 0) * 100, 100), y2: height },
        { x1: 0, y1: clamp(height - pos(yi, 0) * height, height), x2: 100, y2: clamp(height - pos(yi, 0) * height, height) },
      ],
    };
  }, [rows, me, ranges, collapsed, vertical, selIdx, xi, yi, height, refLine]);

  // Turn a tap into the players under it. The SVG scales uniformly from a
  // 100-wide viewBox, so client coordinates map straight back through its box.
  const handleTap = (e) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box || !box.width) return;
    const vx = ((e.clientX - box.left) / box.width) * 100;
    const vy = ((e.clientY - box.top) / box.height) * height;
    const hits = view.dots
      .filter((dt) => !dt.self && dt.row)
      .map((dt) => ({ dt, d: Math.hypot(dt.cx - vx, dt.cy - vy) }))
      .filter((h) => h.d <= TAP_R)
      .sort((a, b) => a.d - b.d);
    if (!hits.length) { setMenu(null); return; }
    if (hits.length === 1) { setMenu(null); onPickPlayer(hits[0].dt.row); return; }
    // Several players under one finger — ask rather than guess. Anchored at the
    // tap and clamped so the list stays on the card.
    setMenu({
      left: Math.max(4, Math.min(96, vx)),
      top: (Math.max(0, Math.min(height, vy)) / height) * 100,
      flip: vy > height * 0.55,
      items: hits.slice(0, 6).map((h) => h.dt),
    });
  };

  const [segX, segY] = [segData[xi], segData[yi]];
  const selSeg = collapsed ? segData[selIdx] : null;
  // Value-added color band, matching the bars: green above +0.05, red below
  // −0.05, grey in the neutral middle.
  const vaColor = (v) => (v > 0.05 ? "text-green-600" : v < -0.05 ? "text-red-600" : "text-stone-400");
  const label = collapsed
    ? `${selSeg.sub} value added — ${name} at ${sgn(me[selIdx])} against ${scatter.n} qualified players`
    : `${segY.sub} against ${segX.sub} value added — ${name} at ${sgn(me[xi])} ${segX.sub}, ${sgn(me[yi])} ${segY.sub}, among ${fmtNum(scatter.n)} qualified players`;

  return (
    <>
      {/* No axis titles on the plot itself — a corner label lands right where
          the extremes of the other axis sit. The chips below name both axes
          and carry the arrow of the one they own. */}
      {/* Headroom for the reference line's label, so it sits clear of the plot
          rather than on top of the dots. */}
      <div className={`relative mt-1 ${view.ref ? "pt-3" : ""}`}>
        {view.ref && refLine.label && (
          <div
            className={`absolute text-[7px] leading-none font-semibold text-stone-500 whitespace-nowrap pointer-events-none ${view.ref.vertical ? "-translate-y-full" : "-translate-x-1/2"}`}
            style={{ left: `${view.ref.left}%`, top: view.ref.vertical ? `${view.ref.top}%` : 0 }}
            title={refLine.title || undefined}
          >
            {refLine.label}
          </div>
        )}
        {/* Quadrant names sit in their own rows above and below the plot —
            [top-left, top-right, bottom-left, bottom-right] — so they never
            land on a dot or a guide line. Only the full scatter has quadrants. */}
        {quadrants && !collapsed && (
          <div className="flex justify-between gap-2 px-0.5 mb-1.5 text-[8px] italic leading-none text-stone-400 pointer-events-none select-none" aria-hidden="true">
            <span>{quadrants[0]}</span><span>{quadrants[1]}</span>
          </div>
        )}
        <svg
          ref={svgRef}
          viewBox={`0 0 100 ${height}`}
          className="w-full block overflow-visible touch-manipulation"
          onClick={handleTap}
          role="img"
          aria-label={`${label}. Tap a grey dot to open that player; the ranking table above lists the same players as buttons.`}
        >
          {/* League baseline — where the stat is worth exactly nothing. */}
          {view.guides.map((g, i) => (
            <line key={i} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke="#e7e5e4" strokeWidth="0.4" />
          ))}
          {view.dots.filter((dt) => !dt.self).map((dt, i) => (
            <circle key={i} cx={dt.cx} cy={dt.cy} r={view.r} fill="#d6d3d1" fillOpacity="0.8" />
          ))}
          {/* Reference line, drawn over the cloud so it reads against it. */}
          {view.ref && (
            <line
              x1={view.ref.line.x1} y1={view.ref.line.y1} x2={view.ref.line.x2} y2={view.ref.line.y2}
              stroke="#57534e" strokeWidth="0.4" strokeDasharray="2 1.5" strokeOpacity="0.8"
            />
          )}
          {/* Guides dropping the player's point onto the axes, so the chips
              below read as the coordinates of the black dot. */}
          {!collapsed && (
            <>
              <line x1={view.self.cx} y1={view.self.cy} x2={view.self.cx} y2={height} stroke="#1c1917" strokeWidth="0.25" strokeDasharray="1.5 1.5" strokeOpacity="0.45" />
              <line x1={view.self.cx} y1={view.self.cy} x2="0" y2={view.self.cy} stroke="#1c1917" strokeWidth="0.25" strokeDasharray="1.5 1.5" strokeOpacity="0.45" />
            </>
          )}
          <circle cx={view.self.cx} cy={view.self.cy} r="2.4" fill="#fff" />
          <circle cx={view.self.cx} cy={view.self.cy} r="1.5" fill="#1c1917" />
        </svg>
        {quadrants && !collapsed && (
          <div className="flex justify-between gap-2 px-0.5 mt-1.5 text-[8px] italic leading-none text-stone-400 pointer-events-none select-none" aria-hidden="true">
            <span>{quadrants[2]}</span><span>{quadrants[3]}</span>
          </div>
        )}
        {menu && (
          // Disambiguation menu: one tap landed on several players, so name
          // them and let the next tap choose. Anything else dismisses.
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} aria-hidden />
            <div
              className={`absolute z-20 ${menu.flip ? "-translate-y-full -mt-2" : "mt-2"} ${menu.left > 60 ? "-translate-x-full" : ""}`}
              style={{ left: `${menu.left}%`, top: `${menu.top}%` }}
            >
              <div className="min-w-[7.5rem] rounded-sm border border-stone-300 bg-white shadow-md overflow-hidden">
                <div className="px-1.5 py-0.5 text-[7px] uppercase tracking-wider text-stone-400 border-b border-stone-100">{menu.items.length} players here</div>
                {menu.items.map((dt, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => { setMenu(null); onPickPlayer(dt.row); }}
                    className="w-full flex items-baseline justify-between gap-2 px-1.5 py-1 text-left hover:bg-stone-100 focus-visible:outline-none focus-visible:bg-stone-100"
                  >
                    <span className="truncate text-[9px] font-medium text-stone-800">{dt.row.name}</span>
                    <span className="shrink-0 text-[8px] tabular-nums text-stone-500">{collapsed ? sgn(dt.v[selIdx]) : `${sgn(dt.v[yi])} / ${sgn(dt.v[xi])}`}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      {/* Stat chips — the selectors the bars used to be. Each carries the
          player's rate (black) and his value added, and the two axis chips are
          flagged with the arrow of the axis they own. */}
      <div className="mt-2 grid gap-1" style={{ gridTemplateColumns: `repeat(${segData.length}, minmax(0, 1fr))` }}>
        {segData.map((seg, i) => {
          const isSel = selectedSeg === seg.key;
          const shown = Math.abs(seg.selfV) < 0.005 ? 0 : seg.selfV;
          const axis = i === xi ? "→" : i === yi ? "↑" : null;
          return (
            <button
              key={seg.key}
              type="button"
              onClick={() => onSelect(seg.key)}
              aria-pressed={isSel}
              title={`${seg.cat || seg.sub} — ${isSel ? "back to the scatter" : "collapse the plot onto this stat and filter the card"}`}
              className={`flex flex-col items-center gap-0.5 min-w-0 rounded px-1 py-1 border transition-colors ${isSel ? "bg-stone-200 border-stone-800 ring-1 ring-stone-800" : "bg-white border-stone-200 hover:bg-stone-100"}`}
            >
              <span className="text-[7px] uppercase tracking-wide text-stone-400 leading-none">{seg.sub}{seg.headUnit || ""}{axis && !collapsed ? ` ${axis}` : ""}</span>
              {seg.head !== undefined && (
                <span className="text-[11px] font-bold text-stone-900 tabular-nums leading-none">{seg.head == null ? "–" : seg.head}</span>
              )}
              <span className={`text-[8px] font-semibold tabular-nums leading-none ${vaColor(shown)}`}>{sgn(shown)}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}


// League context for one category of one player-season (By-Player search only).
// Everything is computed from the /api/players index passed in via `context`:
//   poolsBySeason  Map<season, row[]>  every player-season, grouped by season
//   allRows        row[]               every player-season, flat (all-time pool)
//   self           the player object   (name, slug, seasons[]) for identity/trend
// The ranking metric is per-game category VA so longevity doesn't dominate a
// per-game breakdown; the >=1/3-GP floor guards against tiny-sample outliers.
// `seasonOnly` keeps the card to the season itself — the rankings and the
// split row — without the all-time board or the by-season trend (a single
// game's card, where the season so far is the whole question).
// The breakdown row a jump to "Recent games" should open on: what the card
// is reading now. A picked bar is that stat (a shot distance is its shot
// type: 3PT -> 3-Pointers, Rim -> 2-Pointers); a Scoring card opened from
// Points is Points; otherwise the card's own section or category. D Rating
// rides with Defense, as it does on the breakdown.
const ZONE_CAT = { ft: "Free Throws", tp: "3-Pointers", two: "2-Pointers", z03: "2-Pointers", z310: "2-Pointers", z1016: "2-Pointers", z16xp: "2-Pointers" };
export function recentCat(catKey, seg, focusCat) {
  const cat = seg ? ZONE_CAT[seg] || seg : catKey === "Scoring" && focusCat === "Points" ? "Points" : catKey;
  return cat === "D Rating" ? "Defense" : cat || null;
}

export function CategoryContext({ p: pProp, catKey, focusCat = null, initial = null, lga, rateMode, context, defs = null, defActive = false, defScope = "rs", seasonOnly = false }) {
  // The pools below are scored season by season, so they need the same
  // baseline getter the card above them was handed (lib/va-mode.js) — a rank
  // computed against the standard baseline under a USG-ADJ card would be a
  // different statistic from the value it ranks.
  const lgaFor = useLgaFor();
  // Ids for the shot-distribution discs' SVG blur filters. Unique to this
  // card, and defined once per card rather than once per disc — the same id
  // six times over (and again in every other open card) is a duplicate id.
  const blobId = useId().replace(/:/g, "");
  const { poolsBySeason, allRows, self: ownerSelf } = context;
  // The card owner — the player whose breakdown row opened this drill-in.
  const ownerSeasonKey = pProp.season || context.season;

  // Tapping another player's row in the season-rank leaderboard (View 1) below
  // re-points the WHOLE card at them — every view (rank, percentile, all-time,
  // trend) recomputes for that player — without leaving the drill-in. `null`
  // means the card is still showing its owner. Reset whenever the owner or
  // category changes so a reused instance never carries a stale focus.
  const [focusRow, setFocusRow] = useState(null);
  useEffect(() => { setFocusRow(null); }, [ownerSelf?.slug, ownerSelf?.name, ownerSeasonKey, catKey]);
  const focused = !!focusRow;
  // The rankings' Player header arms a bigger move: while armed, a row tap
  // leaves the card for that player's By Player career (lib/player-nav.js)
  // instead of re-pointing the card at them.
  const goToPlayer = usePlayerNav();
  // "Recent games" in the card's top corner: By Season's game list, on the
  // shown player's team, his latest game open (lib/games-nav.js).
  const goToRecentGames = useGamesNav();
  // Two taps, like the trend bars' Go: the first turns the words into a Go.
  const recentGo = useGatedGo();
  useEffect(() => { recentGo.disarm(); }, [recentGo.disarm, focusRow, catKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nameArmed, setNameArmed] = useState(false);
  useEffect(() => { setNameArmed(false); }, [focusRow, ownerSelf?.slug, ownerSelf?.name, ownerSeasonKey, catKey]);

  // Tapping a bar in the by-season trend (View 6) arms a "Go →" popup for that
  // season. Unlike the mini leaderboard above — which re-points the card in
  // place — this navigates the page itself to that player-season (the By
  // Season leaderboard switches season/team and opens the row; By Player opens
  // the season). That's a big enough jump to gate behind the same two-step
  // confirmation the compare panel's compared-player chip uses; useGatedGo
  // owns the shared mechanics.
  const seasonGo = useGatedGo();
  const trendRowRef = useRef(null);

  // The player every view is about: the owner, or the tapped player. Their
  // identity entry is the owner's index entry by default, or one rebuilt from
  // the all-time pool (name/slug + every matching season) so the trend view
  // still has their whole career to plot.
  const p = focusRow || pProp;
  const self = useMemo(() => {
    if (!focusRow) return ownerSelf;
    const seasons = allRows.filter((r) => samePlayer(r, focusRow));
    return { name: focusRow.name, slug: focusRow.slug || null, seasons };
  }, [focusRow, ownerSelf, allRows]);

  // Leaderboard rows don't carry a season field (the whole board is one
  // season) — the caller passes it on the context instead.
  const seasonKey = p.season || context.season;
  // Memoized: every pool below lists it as a dependency, and a fresh object
  // each render re-ran all of them — the five-figure all-time scan included —
  // on any state change at all (arming a header, tapping a trend bar).
  const selfRow = useMemo(() => ({ ...p, name: self.name, slug: self.slug || null }), [p, self.name, self.slug]);
  // "/G" toggle. On (default): every rank/percentile/trend/value in this card
  // is PER-GAME category VA. Off: the whole card re-sorts and re-labels on
  // TOTAL category VA instead (a full season outranks a half one at the rate).
  const [perGame, setPerGame] = useState(initial?.perGame ?? true);
  // SEASONS / CAREERS switch on the all-time board (view 4). SEASONS ranks
  // single player-seasons — the reading the rest of the card is about; CAREERS
  // sums each player's seasons and ranks the careers instead, so the board
  // answers "where does this scorer rank among scorers" rather than "where
  // does this season rank among seasons". The /G toggle still decides whether
  // either one reads as a total or per game.
  const [boardMode, setBoardMode] = useState(initial?.boardMode || "seasons");
  const careerBoard = boardMode === "careers";
  // Split filter. Tapping a bar in View 2 scopes the WHOLE card — season
  // leaderboard, all-time board, and the by-season trend — to that single
  // component's value added (one shot distance, or one stat) instead of the
  // rolled-up category. null = the normal rolled-up view.
  const [selectedSeg, setSelectedSeg] = useState(initial?.seg ?? null);
  // Scoring card's 2-point split. false (default): the four 2-point distances,
  // each against its own zone FG% — they sum, with FT and 3PT, to IMPACT.
  // true: one 2PT bar against the league-wide 2P% — so FT + 2PT + 3PT sum to
  // EFF instead. Tapping the "2-Pointers" header flips it, and the header
  // total follows (Impact ↔ Eff).
  const [twoMerged, setTwoMerged] = useState(!!initial?.twoMerged);
  // League-average reference line on the by-season trend of a shot-
  // distribution reading: false = the whole league, true = only the player's
  // role group (Guards / Wings / Bigs, lib/role-model.js). Flipped by tapping
  // the line's legend.
  const [refByRole, setRefByRole] = useState(false);
  // When VA+ is the active metric, the Defense drill-in folds D Rating into
  // every ranking/percentile/all-time/trend figure — so the context matches
  // the Defense group's VA+ total (Blocks + Steals + D Rating), not just the
  // two box-score stocks. Only the Defense group carries it; individual
  // Blocks/Steals drill-ins stay pure box-score VA.
  const withDef = defActive && catKey === "Defense" && !!defs;

  // Made/attempted (FG%) label on the card's Per 36 / Per G toggle — the same
  // divisor catRateLabel gives every other category's rate, so one column of
  // the mini leaderboard can't be reading a different normalization from the
  // row above it (and the fine print under it can name one of them). The FG%
  // is scale-invariant, so it's unchanged either way. Under Per G, the /G
  // toggle off reads the season's totals, as the bar headlines do. A 2-point
  // distance passes its own games/minutes (`seg.games`/`seg.minutes`): on a
  // row tonight's games have moved, the zones cover less than its G.
  // The one normalization every raw box-score figure on the card reads at.
  // The toggle (labelled /G or /36 after the breakdown's rate mode) picks
  // between that rate and the season (or postseason) total it sums to.
  const rateKind = !perGame ? "total" : rateMode === "per36" ? "per36" : "perG";
  const maLabel = (made, att, r, seg = null) => {
    const pct = att > 0 ? fmtNum((made / att) * 100, 1) : "0.0";
    // Counts can be fractional (FTA ÷ 2.2 trips, zone-scaled shots): round
    // them for display only, so the % matches the unrounded value ranked on.
    if (!perGame) return `${fmtNum(made)}/${fmtNum(att)} (${pct}%)`;
    const div = rateMode === "per36"
      ? (((seg?.minutes ? seg.minutes(r) : r.mp) || 1) / 36)
      : ((seg?.games ? seg.games(r) : r.gp) || 1);
    return `${fmtNum(made / div, 1)}/${fmtNum(att / div, 1)} (${pct}%)`;
  };

  // Split breakdown. Every "Basic" group card swaps the single percentile strip
  // for a row of vertical value-added bars — one per component of the group —
  // so the reader sees WHERE the group's value comes from:
  //   Scoring     the six shot distances (FT · rim / floater / mid / deep mid ·
  //               3PT), or its four scoring categories when the season has no
  //               shot-location bake
  //   2-Pointers  its four 2-point distances
  //   Passing     Assists · Turnovers
  //   Rebounding  D Rebounds · O Rebounds
  //   Defense     Blocks · Steals (· D Rating, when VA+ is the active metric)
  // Each bar is a value-added distribution strip against the same season field
  // the rankings above use, headlined by the player's own rate at that
  // component and labeled with his value added — so a card's bars sum to the
  // value the rolled-up row already shows, split by where it comes from. A
  // single (non-group) category has nothing to split, so its card skips the
  // section entirely rather than falling back to a lone percentile strip.
  // Defined before `metric` so a selected bar can drive every ranking below;
  // each `val` takes the season's league averages so the all-time/trend
  // rankings stay era-fair.
  //
  // Shot distances are deliberately kept out of the core VA vectors (no
  // shot-location data before 1996-97), which is why the zone split is gated on
  // the season carrying a zoneFG baseline and the player carrying zone attempts.
  const showZones = (catKey === "Scoring" || catKey === "2-Pointers") && !!lga?.zoneFG && hasZoneData(p);
  // Focus from the breakdown: tapping one row of a section (Blocks under
  // Defense, 3-Pointers under Scoring) opens the section's card already
  // reading that stat, as if its bar had been tapped. On the six-distance
  // Scoring card, 3-Pointers and Free Throws are the 3PT and FT bars, and
  // 2-Pointers flips the header from Impact to Eff (one 2PT bar against the
  // league 2P%, the same 2P value added the row shows) and selects that bar.
  // Points is the whole card. Layout effect, so the card never paints
  // unfocused first.
  useLayoutEffect(() => {
    if (!focusCat) return;
    if (catKey === "Scoring" && showZones) {
      setTwoMerged(focusCat === "2-Pointers");
      setSelectedSeg({ "2-Pointers": "two", "3-Pointers": "tp", "Free Throws": "ft" }[focusCat] || null);
      return;
    }
    const isSeg = VA_GROUP_BY_KEY[catKey]?.cats.includes(focusCat) || (focusCat === "D Rating" && withDef);
    setSelectedSeg(isSeg ? focusCat : null);
  }, [focusCat, catKey, showZones, withDef]);
  const ZONES = useMemo(() => {
    if (!showZones) return null;
    // group: "ft" | "2p" | "3p" — drives the section headers and the
    // 2-Pointers-only filter. m/a pull the made/attempted for the FG%
    // headline. dist is the shot-distance range printed under the nickname
    // (2-point zones only — "FT" and "3PT" are distances in themselves).
    // era gates the all-time/trend pools: the four 2-point zones only exist
    // from 1996-97 on, while FT and 3PT are defined every season.
    //
    // The 2-point distances are basketball-reference's alone, so on a row
    // tonight's games have moved they still stand at the last bake: `games`
    // and `minutes` are what they cover (scoring.js::zoneGames), which every
    // per-game reading of them divides by instead of the row's own G.
    const zone = (key, sub, group, extra) => {
      const base = group === "2p" ? { games: zoneGames, minutes: zoneMinutes } : {};
      return {
        key, sub, group, dist: ZONE_DIST[key],
        era: group === "2p" ? (s) => !!lgaForSeason(s)?.zoneFG : undefined,
        eraNote: group === "2p" ? " with shot-location data (1996-97 on)" : "",
        note: "FG% at that distance",
        head: (r) => (extra.a(r) > 0 ? `${fmtNum((extra.m(r) / extra.a(r)) * 100, 0)}%` : null),
        rate: (r) => maLabel(extra.m(r), extra.a(r), r, base),
        ...base,
        ...extra,
      };
    };
    const all = [
      zone("ft",    "FT",       "ft", { m: (r) => r.ftm || 0,    a: (r) => r.fta || 0,    val: (r, lx = lga) => ((r.ftm / (r.fta || 1)) - lx.laFT) * (r.fta || 0) }),
      zone("z03",   "Rim",      "2p", { m: (r) => r.z03m || 0,   a: (r) => r.z03a || 0,   val: (r, lx = lga) => zoneShotValue(r.z03m || 0, r.z03a || 0, lx.zoneFG?.z03) }),
      zone("z310",  "Float",    "2p", { m: (r) => r.z310m || 0,  a: (r) => r.z310a || 0,  val: (r, lx = lga) => zoneShotValue(r.z310m || 0, r.z310a || 0, lx.zoneFG?.z310) }),
      zone("z1016", "Mid",      "2p", { m: (r) => r.z1016m || 0, a: (r) => r.z1016a || 0, val: (r, lx = lga) => zoneShotValue(r.z1016m || 0, r.z1016a || 0, lx.zoneFG?.z1016) }),
      zone("z16xp", "Deep Mid", "2p", { m: (r) => r.z16xpm || 0, a: (r) => r.z16xpa || 0, val: (r, lx = lga) => zoneShotValue(r.z16xpm || 0, r.z16xpa || 0, lx.zoneFG?.z16xp) }),
      zone("tp",    "3PT",      "3p", { m: (r) => r.tpm || 0,    a: (r) => r.tpa || 0,    val: (r, lx = lga) => 3 * ((r.tpm / (r.tpa || 1)) - lx.la3P) * (r.tpa || 0) }),
    ];
    return catKey === "2-Pointers" ? all.filter((s) => s.group === "2p") : all;
  // perGame/rateMode: each zone's `rate` closes over maLabel, so without them
  // a selected distance kept the normalization it was built under.
  }, [lga, catKey, showZones, perGame, rateMode]);
  const SEGMENTS = useMemo(() => {
    if (ZONES) {
      if (catKey !== "Scoring" || !twoMerged) return ZONES;
      // Merged: the four 2-point distances fold into one 2PT bar, valued
      // against the league-wide 2P% — the same 2P value added the Eff total
      // (and the 2-Pointers row) uses, defined for every season.
      const m2 = (r) => Math.max(0, (r.fgm || 0) - (r.tpm || 0));
      const a2 = (r) => Math.max(0, (r.fga || 0) - (r.tpa || 0));
      const two = {
        key: "two", sub: "2PT", group: "2p",
        note: "2P% vs the league 2P%",
        m: m2, a: a2,
        head: (r) => (a2(r) > 0 ? `${fmtNum((m2(r) / a2(r)) * 100, 0)}%` : null),
        rate: (r) => maLabel(m2(r), a2(r), r),
        val: (r, lx = lga) => { const a = a2(r); return a > 0 ? 2 * ((m2(r) / a) - lx.la2P) * a : 0; },
      };
      return [ZONES[0], two, ZONES[ZONES.length - 1]];
    }
    const grp = VA_GROUP_BY_KEY[catKey];
    if (!grp) return null;
    // One bar per member category. Value added is the category's own VA, so the
    // bars sum to exactly the group row that opened this card. The headline is
    // the player's rate at that stat — FG% for the shooting categories, the
    // counting rate otherwise.
    const segs = (SEG_ORDER[catKey] || grp.cats).map((cat) => ({
      key: cat, sub: SEG_SUB[cat] || cat, cat,
      note: CAT_SHOOTING[cat] ? "FG%" : rateKind === "total" ? "total" : `${rateKind === "perG" ? "per-game" : "per-36"} rate`,
      // A per-36 headline is not the reading a bare "BLK 3.7" invites, so the
      // chip's own label carries the unit in that mode. Per-game is the
      // default reading and FG% says what it is, so neither needs one.
      headUnit: !CAT_SHOOTING[cat] && rateKind === "per36" ? "/36" : "",
      head: (r) => {
        if (CAT_SHOOTING[cat]) {
          const [m, a] = CAT_SHOOTING[cat](r);
          return a > 0 ? `${fmtNum((m / a) * 100, 0)}%` : null;
        }
        const v = r[CAT_COUNTING[cat][0]] || 0;
        // Toggle off is the raw total in either rate mode; on, the rate the
        // breakdown is set to (per 36 or per game).
        if (!perGame) return String(v);
        return rateMode === "per36" ? fmtNum((v / (r.mp || 1)) * 36, 1) : fmtNum(v / (r.gp || 1), 1);
      },
      rate: (r) => (CAT_SHOOTING[cat] ? maLabel(...CAT_SHOOTING[cat](r), r) : catRateLabel(r, cat, rateKind)),
      val: (r, lx = lga) => catVATotal(r, lx, cat),
    }));
    // D Rating is the Defense group's fifth stat whenever VA+ is the active
    // metric — without it the bars would fall short of the row they explain.
    // Rated seasons only (2000-01 on for play-by-play, earlier where the
    // box-score estimate is baked), so it gates the all-time/trend pools.
    if (withDef) {
      segs.push({
        key: "D Rating", sub: SEG_SUB["D Rating"], cat: "D Rating", scaleFree: true,
        era: (s) => !!defs?.[s],
        eraNote: " with defensive ratings",
        note: "defensive rating",
        head: (r, lx = lga, s = seasonKey) => {
          const dr = defVAInfo(r, r.mp, lx, defs, s, defScope)?.drtg;
          return dr == null ? null : fmtNum(dr, 1);
        },
        rate: (r, lx = lga, s = seasonKey) => {
          const dr = defVAInfo(r, r.mp, lx, defs, s, defScope)?.drtg;
          return dr == null ? "–" : `${fmtNum(dr, 1)} DRTG`;
        },
        val: (r, lx = lga, s = seasonKey) => defVAInfo(r, r.mp, lx, defs, s, defScope)?.dva ?? 0,
      });
    }
    return segs;
  }, [ZONES, twoMerged, lga, catKey, perGame, rateMode, withDef, defs, defScope, seasonKey]);
  // The two headline totals over the six shot-distance bars are readings in
  // their own right, so they select exactly like a bar does — the season
  // leaderboard, the all-time board and the by-season trend all re-rank on
  // them. Having no bar of their own is the only thing that sets them apart:
  //   EFF     3P + 2P + FT value added, the scoring rows' shooting value
  //   IMPACT  the six shot-distance values summed
  // EFF is box-score shooting value, defined for every season, so it ranks
  // against the whole index. IMPACT is only as old as shot-location data, so
  // it carries the same era gate the four 2-point zones do.
  const TOTAL_SEGMENTS = useMemo(() => {
    if (!SEGMENTS || !showZones || catKey === "2-Pointers") return null;
    // True shooting — points per shooting possession — is the rate column for
    // both: they are two readings of scoring efficiency, and TS% is the one
    // rate the whole six-distance row is about. (Scale-free, so the card's /G
    // toggle leaves it alone, same as every other FG% on the card.)
    const ts = (r) => {
      const den = 2 * ((r.fga || 0) + 0.44 * (r.fta || 0));
      return den > 0 ? `${fmtNum(((r.pts || 0) / den) * 100, 1)}% TS` : "–";
    };
    return [
      {
        key: "eff", sub: "Eff", note: "3P + 2P + FT value added", rate: ts, scaleFree: true,
        // One valueAddByCategory per row (the same call catVATotal makes),
        // three keys off it — the all-time pool runs to five figures.
        val: (r, lx = lga) => {
          const by = r?.catVA || valueAddByCategory(r, lx);
          return (by["3-Pointers"] || 0) + (by["2-Pointers"] || 0) + (by["Free Throws"] || 0);
        },
      },
      {
        key: "impact", sub: "Impact", note: "the six shot-distance values summed", rate: ts, scaleFree: true,
        era: (s) => !!lgaForSeason(s)?.zoneFG,
        eraNote: " with shot-location data (1996-97 on)",
        val: (r, lx = lga, s = seasonKey) => ZONES.reduce((t, seg) => t + seg.val(r, lx, s), 0),
        // FT and 3PT over the row's G, the 2-point distances over theirs.
        perG: (r, lx = lga, s = seasonKey) => ZONES.reduce((t, seg) => t + segPerGame(seg, r, lx, s), 0),
      },
    ];
  }, [SEGMENTS, ZONES, showZones, catKey, lga, seasonKey]);
  // The component the card is currently filtered to (null unless a bar — or
  // one of the two totals — is tapped). Clears itself if the segment list no
  // longer holds the key (e.g. switching from Scoring to 2-Pointers with
  // FT/3PT selected).
  // Shot-distribution readings. Tapping a disc in the Shot distribution row
  // re-points the whole card at that distance's SHARE of the player's shots
  // (FTA ÷ 2.2 counted as trips, the same denominators the discs use) in place
  // of value added: the leaderboard, the all-time board and the by-season
  // trend all rank on it. A share is already a rate, so the /G toggle leaves
  // it alone, and a career's share is attempts-weighted (num/den summed), not
  // its seasons' shares added up.
  const SHARE_SEGMENTS = useMemo(() => {
    if (!showZones || !SEGMENTS) return null;
    // Every share is of the box score's own shots — FGA plus FTA ÷ 2.2 trips
    // — which ESPN's live box carries, so all of them read through tonight's
    // games at the row's live G. The box score knows a player's 2-point
    // attempts but not where they came from; basketball-reference's zones do,
    // so a 2-point distance takes its part of the zones and applies it to the
    // box score's 2PA. (The zones can't be used as counts: they are rebuilt
    // from rounded percentages and miss the box score by a shot or more in
    // about one season in eleven, which once left a card's six discs summing
    // to 102%.) FT + 3PT + the four distances are then exactly the box
    // score's shots, and a card's discs sum to 100%. The 2-Pointers card's
    // four are shares of 2-point attempts, and sum to 100% the same way.
    const trips = (r) => (r.fta || 0) / 2.2;
    const twoPA = (r) => Math.max(0, (r.fga || 0) - (r.tpa || 0));
    const zoneSegs = SEGMENTS.filter((seg) => seg.games);
    const zoneSum = (r) => zoneSegs.reduce((t, seg) => t + (seg.a(r) || 0), 0);
    const onlyZones = zoneSegs.length === SEGMENTS.length;
    const den = onlyZones ? twoPA : (r) => (r.fga || 0) + trips(r);
    return SEGMENTS.map((seg) => {
      const num = seg.games
        ? (r) => { const z = zoneSum(r); return z > 0 ? ((seg.a(r) || 0) / z) * twoPA(r) : 0; }
        : seg.key === "ft" ? trips : (r) => seg.a(r) || 0;
      return {
        key: `share:${seg.key}`, sub: `${seg.sub} dist.`, share: true, zone: seg.key,
        note: `share of his shots from ${seg.key === "ft" ? "the line (FTA ÷ 2.2 as trips)" : seg.dist ? `${seg.sub} (${seg.dist})` : seg.sub}`,
        era: seg.era, eraNote: seg.eraNote || "",
        num, den,
        // Qualify on total shot volume, not attempts at this one distance —
        // a share ranking that only admits high-volume zone shooters would
        // hide the low end of the scale.
        a: den,
        rate: (r) => maLabel(num(r), den(r), r),
        val: (r) => { const d = den(r); return d > 0 ? num(r) / d : 0; },
      };
    });
  }, [showZones, SEGMENTS, rateMode, perGame]);
  const selSeg = (selectedSeg
    && [...(SEGMENTS || []), ...(TOTAL_SEGMENTS || []), ...(SHARE_SEGMENTS || [])].find((s) => s.key === selectedSeg)) || null;
  const shareMode = !!selSeg?.share;
  // Seasons a filtered card can rank against — everything, unless the selected
  // component only exists for part of league history.
  const segEra = (season) => !selSeg?.era || selSeg.era(season);
  // The selected component's rate, replacing the rolled-up category's rate
  // label in the mini leaderboard while filtered. That board is one season, so
  // the card's own league averages apply to every row on it.
  const segRateLabel = (r) => selSeg.rate(r, lga, seasonKey);
  // Attempts behind the reading the card ranks on, when it is a shooting one —
  // a shot-distance bar, a shooting category's bar, or a shooting category
  // itself — else null, and no attempts floor applies (Eff and Impact are
  // whole scoring rows, not one shot).
  const shotAtt = selSeg
    ? (selSeg.a ? selSeg.a : CAT_SHOOTING[selSeg.cat] ? (r) => CAT_SHOOTING[selSeg.cat](r)[1] || 0 : null)
    : (CAT_SHOOTING[catKey] ? (r) => CAT_SHOOTING[catKey](r)[1] || 0 : null);
  // Most games anyone played in each season of this pool — the attempts floor
  // for that season's rows (see SHOT_ATT_PER_G).
  const maxGpBySeason = useMemo(() => {
    const m = new Map();
    for (const [season, rows] of poolsBySeason) {
      let g = 0;
      for (const r of rows) if ((r.gp || 0) > g) g = r.gp;
      m.set(season, g);
    }
    return m;
  }, [poolsBySeason]);
  const attFloorFor = (season) => shotAtt ? Math.ceil(SHOT_ATT_PER_G * (maxGpBySeason.get(season) || 0)) : 0;
  const attFloor = attFloorFor(seasonKey);
  const shotQual = (r) => !shotAtt || shotAtt(r) >= attFloorFor(r.season ?? seasonKey);

  // The card's metric for one stat line as a SEASON TOTAL, before the /G
  // toggle divides it (and folding in the row's D Rating when withDef). When a
  // bar in the split row is selected it becomes that component's value added
  // instead. The careers board sums this across a player's seasons — each
  // priced against its own season's baselines — and divides by CAREER games,
  // which is why the total and the per-game reading are two functions here
  // rather than one.
  const metricTotal = (r, lgaX, seasonOf = seasonKey) => {
    if (selSeg) {
      // A component the season predates (a 2-point zone before 1996-97, a
      // defensive rating before the bake) has no league baseline; treat it as
      // no value rather than comparing against a 0% league FG%.
      if (!segEra(seasonOf)) return 0;
      return selSeg.val(r, lgaX, seasonOf);
    }
    let v = catVATotal(r, lgaX, catKey);
    if (withDef && r.mp > 0) v += defVAInfo(r, r.mp, lgaX, defs, seasonOf, defScope)?.dva ?? 0;
    return v;
  };
  // The metric every per-season view ranks and displays on, on the /G toggle.
  const metric = (r, lgaX, seasonOf = seasonKey) => {
    if (perGame && !shareMode && (selSeg?.games || selSeg?.perG)) {
      return segEra(seasonOf) ? segPerGame(selSeg, r, lgaX, seasonOf) : 0;
    }
    const v = metricTotal(r, lgaX, seasonOf);
    return perGame && !shareMode ? v / (r.gp || 1) : v;
  };
  // Pools follow the Explore scope selector; say so in the fine print.
  const scopeNoun = context.scope === "regular" ? "regular-season"
    : context.scope === "combined" ? "combined (RS+PO)" : "playoff";
  // Same selector as the scope buttons at the top of the page, for the ranking
  // header (the card already names the player and season above, so the header
  // says WHICH pool the rank is against instead of repeating them). Combined
  // abbreviates "Regular Season" — spelled out it wraps to two lines beside the
  // rank on a phone.
  const scopeTitle = context.scope === "regular" ? "Regular Season"
    : context.scope === "combined" ? "Reg Seas & Playoffs" : "Playoffs";
  // Which baseline this pool's rows are scored against (spec §4.8). A playoff
  // pool is playoff lines and takes the blended playoff baseline; the other two
  // stay on the regular season. Combined rows are a summed regular season plus
  // playoff run whose minute split the pooled index does not carry, so they are
  // ranked on the regular-season baseline — every row in the pool the same way,
  // which is what a ranking needs, even though the board they came from prices
  // each row's own mix (scoring.js::combinedLga).
  const poolScope = context.scope === "playoffs" ? "po" : "rs";

  const d = useMemo(() => {
    // Ranking metric — total category VA, or per-game when the /G toggle is on
    // (see `metric`). Season pool (views 1 & 2): qualified = played >= 1/3 of
    // this player's GP.
    const floor = Math.max(1, Math.ceil((p.gp || 1) / 3));
    const pool = (poolsBySeason.get(seasonKey) || [])
      .filter((r) => (shotAtt || (r.gp || 0) >= floor) && r.mp > 0 && (shotQual(r) || samePlayer(r, selfRow)))
      .map((r) => ({ r, m: metric(r, lga, seasonKey) }))
      .sort((a, b) => b.m - a.m);
    const N = pool.length;
    const selfIdx = pool.findIndex((x) => samePlayer(x.r, selfRow));
    let lo = Math.max(0, selfIdx - 2), hi = Math.min(N, lo + 5); lo = Math.max(0, hi - 5);
    const win = pool.slice(lo, hi).map((x, i) => ({ ...x, rank: lo + i + 1 }));

    // All-time board (view 4), on the SEASONS / CAREERS switch. Both pools are
    // priced season by season against that season's own baselines, which is
    // what makes either sum era-fair; only the active one is built, since each
    // pass is a five-figure scan.
    //
    // Whichever pool it is, the board prints the top three PLUS the player and
    // the rows immediately above and below them: a rank on its own doesn't say
    // whether the next name up is a rounding error away or a tier above.
    const boardWindow = (list, idx) => {
      const want = new Set([0, 1, 2].filter((i) => i < list.length));
      if (idx >= 0) for (const i of [idx - 1, idx, idx + 1]) if (i >= 0 && i < list.length) want.add(i);
      const idxs = [...want].sort((a, b) => a - b);
      // `gap` marks a row the ranks jump to, so a "⋯" can be drawn above it.
      return idxs.map((i, n) => ({ ...list[i], rank: i + 1, isSelf: i === idx, gap: n > 0 && i > idxs[n - 1] + 1 }));
    };

    // SEASONS: every player-season on its own. When a 2-point distance is
    // selected, seasons without shot-location data drop out (their zone value
    // is undefined, not zero).
    //
    // A season still being played is a few games' sample, so the board ranks
    // only the player's own season so far against the finished ones: every
    // other partial season stays off it (a one-game per-game rate tops any
    // real season), and so does the floor, which for a season so far would
    // just be its own handful of games — the field is held to 5 G instead.
    const partialSelf = !!(self.seasons || []).find((s) => s.season === seasonKey)?.partial;
    // A shooting board drops the games floors: its attempts floor already
    // scales with the season's games, and a games floor on top only hides
    // seasons that cleared it.
    const floorA = shotAtt ? 0 : partialSelf ? 5 : Math.min(5, p.gp || 1);
    // CAREERS: the same rows summed per player, so a long prime and a short
    // peak are separable readings of one career — the total on /G off, career
    // value per career game on /G on. The games floor keeps a 12-game career
    // off a per-game board, lowered to the viewed player's own career total so
    // the board never ranks a career against a pool it isn't in.
    let careerFloor = 0, board = [], boardN = 0, boardRank = 0, attLo = null, attHi = null;
    if (seasonOnly) {
      // No all-time board to build.
    } else if (careerBoard) {
      const careers = new Map();
      for (const r of allRows) {
        if (!(r.mp > 0) || !segEra(r.season)) continue;
        const k = comparePlayerKey(r);
        let c = careers.get(k);
        if (!c) careers.set(k, (c = { name: r.name, slug: r.slug || null, gp: 0, att: 0, attNeed: 0, m: 0, sn: 0, sd: 0, first: r.season, last: r.season }));
        c.gp += r.gp || 0;
        // A 2-point distance ranks over the games its zones cover (see rowGames).
        if (selSeg?.games) c.zoneGp = (c.zoneGp || 0) + selSeg.games(r);
        // A career's attempts floor is its seasons' floors summed.
        if (shotAtt) { c.att += shotAtt(r); c.attNeed += attFloorFor(r.season); }
        if (shareMode) { c.sn += selSeg.num(r); c.sd += selSeg.den(r); }
        // Per game, each season's own per-game reading back over its G — the
        // same total, except where a season's zones cover fewer games than it
        // has played (one tonight's games have moved).
        else if (perGame && !selSeg?.games) c.m += metric(r, lgaFor(r.season, poolScope), r.season) * (r.gp || 0);
        else c.m += metricTotal(r, lgaFor(r.season, poolScope), r.season);
        if (r.season < c.first) c.first = r.season;
        // Carry the name as it was spelled in the latest season on record.
        if (r.season > c.last) { c.last = r.season; c.name = r.name; }
      }
      const selfCareer = careers.get(comparePlayerKey(selfRow)) || null;
      careerFloor = shotAtt ? 0 : Math.min(CAREER_GP_FLOOR, selfCareer?.gp || CAREER_GP_FLOOR);
      const list = [...careers.values()]
        .filter((c) => c === selfCareer || (c.gp >= careerFloor && c.att >= c.attNeed))
        .map((c) => ({ r: c, m: shareMode ? (c.sd > 0 ? c.sn / c.sd : 0) : perGame ? c.m / ((selSeg?.games ? c.zoneGp : c.gp) || 1) : c.m }))
        .sort((a, b) => b.m - a.m);
      boardN = list.length;
      const idx = selfCareer ? list.findIndex((x) => x.r === selfCareer) : -1;
      boardRank = idx + 1;
      board = boardWindow(list, idx);
    } else {
      const list = allRows
        .filter((r) => r.mp > 0 && segEra(r.season) && (r.season === seasonKey && samePlayer(r, selfRow)
          ? true
          : !r.partial && (r.gp || 0) >= floorA && shotQual(r)))
        .map((r) => ({ r, m: metric(r, lgaFor(r.season, poolScope), r.season) }))
        .sort((a, b) => b.m - a.m);
      boardN = list.length;
      // The attempts floors the qualified seasons were held to (each season's
      // own), for the fine print — one number, or a range across eras.
      if (shotAtt) for (const { r } of list) {
        if (!shotQual(r)) continue;
        const f = attFloorFor(r.season);
        if (attLo == null || f < attLo) attLo = f;
        if (attHi == null || f > attHi) attHi = f;
      }
      const idx = list.findIndex((x) => x.r.season === seasonKey && samePlayer(x.r, selfRow));
      boardRank = idx + 1;
      board = boardWindow(list, idx);
    }

    // Trend (view 6): this player's own seasons over time. Each season also
    // carries the player's league rank that year on the same metric, so a
    // top-of-league campaign can flag itself above its bar.
    const mine = seasonOnly ? [] : [...(self.seasons || [])]
      .filter((s) => s.mp > 0 && segEra(s.season))
      .sort((a, b) => a.season.localeCompare(b.season))
      .map((s) => {
        const lgaS = lgaFor(s.season, poolScope);
        // Carry the player's slug onto the season row so metric() can fold in
        // D Rating (defVAInfo keys off slug) — self.seasons rows don't have it.
        const sRow = { ...s, name: self.name, slug: self.slug || null };
        const m = metric(sRow, lgaS, s.season);
        // Rank among that season's qualified field (same ≥1/3-GP floor as the
        // season leaderboard above), by strictly-greater count.
        const floorS = Math.max(1, Math.ceil((s.gp || 1) / 3));
        const seasonPool = (poolsBySeason.get(s.season) || [])
          .filter((r) => (shotAtt || (r.gp || 0) >= floorS) && r.mp > 0 && shotQual(r));
        let rank = 1;
        for (const r of seasonPool) if (metric(r, lgaS, s.season) > m) rank += 1;
        // team rides along so a tapped bar can hand the navigation target a
        // complete player-season (season + team + identity).
        // row + lgaS ride along so the armed-bar popup can print that
        // season's rate line at render time (rateMode isn't an input here).
        return { season: s.season, team: s.team || null, m, rank, poolN: seasonPool.length, row: sRow, lgaS };
      });

    return { floor, N, rank: selfIdx + 1, win, top: pool[0]?.r || null,
             floorA, partialSelf, careerFloor, attFloor, attLo, attHi, board, allN: boardN, allRank: boardRank, mine };
  // The helpers this reads (metric, shotQual, segEra, the attempts floors…)
  // are rebuilt each render but are functions of the values listed here:
  // selSeg and catKey decide the reading, defs/defScope/withDef the defensive
  // layer, poolScope the baseline, poolsBySeason the floors.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seasonKey, p.gp, catKey, poolsBySeason, allRows, self, lga, lgaFor, selfRow, perGame, careerBoard, withDef, defs, defScope, poolScope, selSeg, seasonOnly]);

  // Reference line for the by-season trend while the card reads a share of
  // shots: the league's share from this distance, pooled over every attempt in
  // every season the trend spans (shots, not players, are the unit — the same
  // way a player's own share is built). `role` narrows it to the players the
  // role model puts in the same group as this one, each season classified
  // against its own league baseline; the player's own group is the one he
  // logged the most minutes in across those seasons.
  const shareRef = useMemo(() => {
    if (!shareMode || d.mine.length === 0) return null;
    const seasons = d.mine.map((x) => x.season);
    const bases = new Map(seasons.map((s) => [s, seasonBaseline(poolsBySeason.get(s) || [])]));
    const inSpan = new Set(seasons);
    const role = playerRole((self.seasons || []).filter((s) => inSpan.has(s.season) && s.mp > 0), (s) => bases.get(s));
    let n = 0, dn = 0, rn = 0, rd = 0;
    for (const s of seasons) {
      for (const r of poolsBySeason.get(s) || []) {
        if (!(r.mp > 0) || !hasZoneData(r)) continue;
        const num = selSeg.num(r), den = selSeg.den(r);
        if (!(den > 0)) continue;
        n += num; dn += den;
        if (role && classifyRole(r, bases.get(s)) === role) { rn += num; rd += den; }
      }
    }
    if (!(dn > 0)) return null;
    return {
      all: n / dn,
      role: role && rd > 0 ? role : null,
      roleV: rd > 0 ? rn / rd : null,
      span: seasons.length > 1 ? `${seasonTag(seasons[0])}–${seasonTag(seasons[seasons.length - 1])}` : seasonTag(seasons[0]),
    };
  }, [shareMode, selSeg, d.mine, poolsBySeason, self]);
  const refOnRole = refByRole && !!shareRef?.role;
  const refV = shareRef ? (refOnRole ? shareRef.roleV : shareRef.all) : null;

  const segData = useMemo(() => {
    if (!SEGMENTS) return null;
    // Same season field and ≥1/3-GP floor as the ranking pool above.
    const floor = Math.max(1, Math.ceil((p.gp || 1) / 3));
    const pool = (poolsBySeason.get(seasonKey) || []).filter((r) => (r.gp || 0) >= floor && r.mp > 0);
    const N = pool.length;
    return SEGMENTS.map((seg) => {
      const per = (r) => (perGame ? segPerGame(seg, r, lga, seasonKey) : seg.val(r, lga, seasonKey));
      const vals = pool.map(per).sort((a, b) => a - b);
      const selfV = per(selfRow);
      const min = N ? vals[0] : 0, max = N ? vals[N - 1] : 0, med = N ? vals[Math.floor(N / 2)] : 0;
      // The player's own rate at this component (null when there's nothing to
      // show — never shot from here, no rating — so it reads "–" rather than a
      // misleading 0%).
      const head = seg.head(selfRow, lga, seasonKey);
      return { ...seg, selfV, min, max, med, head, vals };
    });
  }, [SEGMENTS, poolsBySeason, seasonKey, p.gp, selfRow, perGame, lga]);

  // One value-added scale shared by every bar in the split row, centred on the
  // league baseline, so bar heights compare across columns (FT's +0.44 really
  // is two-thirds of the rim's −0.66). It spans the widest zone's 2.5th–97.5th
  // percentile of the field rather than its extremes, so one outlier season
  // can't flatten every other bar to a sliver — widened to fit the card's own
  // player when one of his bars runs past it, so his bars always fit whole.
  // Each column also gets a density heatmap of the whole field
  // on that same scale — HEAT_BINS cells from −lim (bottom) to +lim (top),
  // with values past the edge piled into the end cells, then blurred across
  // neighbouring cells so a thin field reads as a soft spread rather than
  // isolated blocks — shaded against the densest cell in the row so columns
  // compare there too.
  const HEAT_BINS = 48;
  const HEAT_KERNEL = [1, 3, 6, 7, 6, 3, 1];
  const barScale = useMemo(() => {
    if (!segData) return null;
    const q = (vals, f) => (vals.length ? vals[Math.min(vals.length - 1, Math.floor(f * vals.length))] : 0);
    let lim = 0;
    for (const s of segData) lim = Math.max(lim, Math.abs(q(s.vals, 0.025)), Math.abs(q(s.vals, 0.975)), Math.abs(s.selfV));
    if (!(lim > 0)) lim = 0.1;
    const bins = segData.map((s) => {
      const b = new Array(HEAT_BINS).fill(0);
      for (const v of s.vals) {
        const i = Math.floor(((v + lim) / (2 * lim)) * HEAT_BINS);
        b[Math.max(0, Math.min(HEAT_BINS - 1, i))] += 1;
      }
      const r = HEAT_KERNEL.length >> 1;
      return b.map((_, i) => HEAT_KERNEL.reduce((acc, k, j) => acc + k * (b[i + j - r] || 0), 0));
    });
    const peak = Math.max(1, ...bins.flat());
    // Faint grid lines at whole points (±1, ±2, …) so a bar's height can be
    // read off the strip. A season-totals scale can run to dozens of points,
    // so the step widens (1 → 2 → 5 → 10 …) to keep at most four lines a side.
    let step = 1;
    for (let k = 0; lim / step > 4; k++) step = [2, 5, 10][k % 3] * 10 ** Math.floor(k / 3);
    const grid = [];
    for (let v = step; v < lim; v += step) grid.push(v, -v);
    return { lim, bins, peak, grid };
  }, [segData]);

  // Scatter plot — the split row's form for the three two-stat groups. A
  // Passing card's two bars are really one relationship (the creator's
  // trade-off: more assists, more turnovers), and a bar apiece can't show it.
  // So Passing / Rebounding / Defense plot their first two components against
  // each other instead: every qualified player in the season in grey, the
  // card's player in black, crosshair at the league baseline. Scoring is left
  // on bars — six shot distances (or four scoring categories pre-1996-97)
  // aren't two axes — and so is the 2-Pointers card.
  //
  // Axes are value added, on the card's /G toggle, exactly like everything else
  // here: that puts the league baseline at the origin and makes up-and-right
  // unambiguously better on both axes (fewer turnovers = positive TOV value).
  // The chips below carry the underlying rates, so nothing is lost. Defense's
  // third component under VA+ (D Rating) has no axis to sit on — it stays a
  // chip, and the caption says it's in the total but not on the plot.
  const SCATTER_H = 58; // viewBox height; width is a fixed 100 so dots stay round
  const axisKeys = SCATTER_AXES[catKey] || null;
  const scatter = useMemo(() => {
    if (!segData || !axisKeys || segData.length < 2) return null;
    const floor = Math.max(1, Math.ceil((p.gp || 1) / 3));
    const pool = (poolsBySeason.get(seasonKey) || []).filter((r) => (r.gp || 0) >= floor && r.mp > 0);
    const per = (seg, r) => (perGame ? segPerGame(seg, r, lga, seasonKey) : seg.val(r, lga, seasonKey));
    // A value per segment for every player, so the scatter, either collapsed
    // dot plot, and the disambiguation menu all read off one pass.
    const rows = pool
      .filter((r) => !samePlayer(r, selfRow))
      .map((r) => ({ row: r, v: segData.map((s) => per(s, r)) }));
    const me = segData.map((s) => s.selfV);
    // Always include the origin so the baseline is on-plot, and always the
    // player's own point so he can't fall outside his own chart.
    const extent = (vals, mine) => {
      const lo = Math.min(0, mine, ...vals), hi = Math.max(0, mine, ...vals);
      const pad = (hi - lo) * 0.08 || 1;
      return [lo - pad, hi + pad];
    };
    return {
      rows, me, n: pool.length,
      ranges: segData.map((s, i) => extent(rows.map((q) => q.v[i]), me[i])),
    };
  }, [segData, axisKeys, poolsBySeason, seasonKey, p.gp, selfRow, perGame, lga]);
  // Where the player's own team defense falls on the collapsed D Rating plot.
  // That plot's axis is value ADDED, not rating, so the team enters it as the
  // value this player would post if he rated exactly as his team does: his edge
  // over the team is zero and all that's left is his share of the team's edge
  // vs league (see defVAInfo). It's the line that separates "better than his
  // own team's defense" from "worse" — right of it, he out-defends his team.
  // Absent for multi-team (2TM) rows and seasons with no team map, where the
  // rating carries no team term to draw.
  const teamRefLine = useMemo(() => {
    if (!selSeg || selSeg.key !== "D Rating") return null;
    const info = defVAInfo(selfRow, selfRow.mp, lga, defs, seasonKey, defScope);
    if (!info || info.w == null || info.teamDrtg == null || !(lga?.laPOSSperM > 0)) return null;
    const v = ((info.w * (info.laDRtg - info.teamDrtg)) / 100) * lga.laPOSSperM * selfRow.mp;
    const drtg = fmtNum(info.teamDrtg, 1);
    return {
      v: perGame ? v / (selfRow.gp || 1) : v,
      drtg,
      team: selfRow.team || null,
      weighted: info.teamW < DEF_TEAM_NOTE_W ? (selfRow.gp || selfRow.g || 0) : 0,
      label: `${selfRow.team || "TEAM"} ${drtg}`,
      title: `The team defense ${self.name} is measured against (${drtg} DRTG vs ${fmtNum(info.laDRtg, 1)} league) — he lands right of this line when he defends better than it${teamLineNote(info, selfRow.team)}`,
    };
  }, [selSeg, selfRow, lga, defs, seasonKey, defScope, perGame, self.name]);

  // Which segment sits on which axis, and which one the card is filtered to
  // (−1 when the plot is showing both). Defense's D Rating chip is on neither
  // axis, so a selection of it matches neither index and collapses horizontally.
  const axisIdx = (k, fallback) => {
    const i = scatter ? segData.findIndex((s) => s.key === k) : -1;
    return i >= 0 ? i : (scatter ? fallback : -1);
  };
  const xi = axisIdx(axisKeys?.[0], 0);
  const yi = axisIdx(axisKeys?.[1], 1);
  const selIdx = scatter && selSeg ? segData.findIndex((s) => s.key === selSeg.key) : -1;

  // Headline total(s) for the split row, shown inline with its section heading.
  // Everywhere but the six-bar Scoring card the bars are the group's own
  // categories, so they sum to exactly the row that opened the card: one
  // "Total". The Scoring card gets two, because its bars re-split 2-point value
  // by shot location and a season's zone attempts don't always reconcile with
  // its total 2PA — Efficiency is the scoring-efficiency component of VA
  // (3P + 2P + FT value added, what the three shooting rows sum to) and Impact
  // is the six distance bars summed. The 2-Pointers card is a partial split of
  // one category, so it gets neither.
  const segTotals = useMemo(() => {
    if (!segData || catKey === "2-Pointers") return null;
    // Collapse a value that rounds to zero so a sliver-negative total doesn't
    // read as a red "-0.00" (same treatment the bars get).
    const zeroed = (v) => (Math.abs(v) < 0.005 ? 0 : v);
    if (!showZones) return { total: zeroed(segData.reduce((s, seg) => s + seg.selfV, 0)) };
    const scale = perGame ? (selfRow.gp || 1) : 1;
    // Impact always sums the six distances, whether or not the 2-point bars
    // are currently merged into one.
    const impact = zeroed(ZONES.reduce((t, seg) => t + (perGame ? segPerGame(seg, selfRow, lga, seasonKey) : seg.val(selfRow, lga, seasonKey)), 0));
    const by = valueAddByCategory(selfRow, lga);
    const eff = (by["3-Pointers"] || 0) + (by["2-Pointers"] || 0) + (by["Free Throws"] || 0);
    return { efficiency: zeroed(eff / scale), impact };
  }, [segData, ZONES, catKey, showZones, selfRow, lga, perGame, seasonKey]);

  // Eff vs Impact scatter — what the six-bar Scoring card shows instead of its
  // distance bars and shot distribution while one of the two headline totals is
  // selected. The two are readings of the same scoring (box-score shooting
  // value against the six distances summed), so plotted raw they fall along one
  // tight diagonal and the cloud says little beyond "they agree". Instead the
  // vertical is what Eff DOESN'T explain: a least-squares line predicting
  // Impact from Eff across the season field, and each player's residual from
  // it. Eff runs along the bottom; above the line, a player's shot-distance
  // value beats what his box-score efficiency alone predicts, below it falls
  // short. Every qualified player in the season with shot-location data in
  // grey, the card's player in black — same season field, ≥1/3-GP floor and /G
  // toggle as the other scatters.
  const effScatter = useMemo(() => {
    if (!TOTAL_SEGMENTS || !segTotals || segTotals.efficiency == null) return null;
    if (selSeg?.key !== "eff" && selSeg?.key !== "impact") return null;
    const [effSeg, impSeg] = TOTAL_SEGMENTS;
    const floor = Math.max(1, Math.ceil((p.gp || 1) / 3));
    const pool = (poolsBySeason.get(seasonKey) || []).filter((r) => (r.gp || 0) >= floor && r.mp > 0 && hasZoneData(r));
    const per = (seg, r) => (perGame ? segPerGame(seg, r, lga, seasonKey) : seg.val(r, lga, seasonKey));
    const others = pool
      .filter((r) => !samePlayer(r, selfRow))
      .map((r) => ({ row: r, eff: per(effSeg, r), imp: per(impSeg, r) }));
    // Fit over the whole field, the card's player included.
    const pts = [...others, { eff: segTotals.efficiency, imp: segTotals.impact }];
    const n = pts.length;
    const mx = pts.reduce((t, q) => t + q.eff, 0) / n;
    const my = pts.reduce((t, q) => t + q.imp, 0) / n;
    let sxy = 0, sxx = 0;
    for (const q of pts) { sxy += (q.eff - mx) * (q.imp - my); sxx += (q.eff - mx) ** 2; }
    const slope = sxx > 0 ? sxy / sxx : 0;
    const icpt = my - slope * mx;
    const resid = (q) => q.imp - (icpt + slope * q.eff);
    // Eff on x (index 0), Impact's residual on y (index 1).
    const rows = others.map((q) => ({ row: q.row, v: [q.eff, resid(q)] }));
    const zeroed = (v) => (Math.abs(v) < 0.005 ? 0 : v);
    const me = [segTotals.efficiency, zeroed(resid({ eff: segTotals.efficiency, imp: segTotals.impact }))];
    const extent = (vals, mine) => {
      const lo = Math.min(0, mine, ...vals), hi = Math.max(0, mine, ...vals);
      const pad = (hi - lo) * 0.08 || 1;
      return [lo - pad, hi + pad];
    };
    // The chips under the plot name the axes and carry the player's value on
    // each — no rate headline (head left undefined, so the chip drops it).
    const chips = [
      { key: "eff", sub: "Eff", selfV: me[0] },
      { key: "impact", sub: "Impact above Exp", selfV: me[1] },
    ];
    return {
      chips, fit: { slope, icpt },
      plot: {
        rows, me, n: pool.length,
        ranges: [0, 1].map((i) => extent(rows.map((q) => q.v[i]), me[i])),
      },
    };
  }, [TOTAL_SEGMENTS, segTotals, selSeg, poolsBySeason, seasonKey, p.gp, selfRow, perGame, lga]);

  const short = CAT_SHORT[catKey] || catKey;
  // Unit on the rate column's header: "/G" whenever its numbers are per-game
  // rates, "/36" under Per 36, nothing over totals or a scale-free reading
  // (TS%, a defensive rating).
  // A rolled-up group (Scoring, Rebounding, …) stays bare too: its cells
  // already carry the unit ("5.0 STK/G"), and "REBOUNDING/G" overruns the column.
  const rateUnit = selSeg?.scaleFree || (!selSeg && VA_GROUP_BY_KEY[catKey]) ? "" : rateKind === "perG" ? "/G" : rateKind === "per36" ? "/36" : "";
  // While a bar in the split row is selected, every heading/column reads as
  // that component ("RIM", "AST") instead of the rolled-up category.
  const metricLabel = selSeg ? selSeg.sub.toUpperCase() : short;
  // Heading for the split row, naming what the card is divided by — the two
  // plotted axes on a scatter, the kind of split otherwise.
  const segHeading = effScatter
    ? "Scoring · Impact above Exp vs Eff"
    : showZones
    ? (catKey === "2-Pointers" ? "2-Pointers · by distance" : "Scoring · by shot distance")
    : scatter ? (selIdx >= 0 ? `${catKey} · ${segData[selIdx].sub} spread` : `${catKey} · ${segData[yi].sub} vs ${segData[xi].sub}`)
    : `${catKey} · by stat`;
  // Total VA is a whole-season figure, so one decimal (matches the leaderboard);
  // per-game figures are an order of magnitude smaller, so show two.
  const sgn = (v, dp = perGame ? 2 : 1) => (v > 0 ? "+" : "") + fmtNum(v, dp);
  // Same figure on the all-time board, where a summed career total runs to
  // five digits against a season total's three. The tenth of a point is noise
  // at that scale, and dropping it keeps the value column the width the season
  // rows set — which is why the rounding is the career board's alone: a season
  // total reads the same here as in the leaderboard above.
  // The card's ranked figure: value added, or — on a shot-distribution
  // reading — the share of shots itself.
  const fmtM = (v) => (shareMode ? `${fmtNum(v * 100, 1)}%` : sgn(v));
  const boardSgn = (v) => (!shareMode && careerBoard && Math.abs(v) >= 1000 ? (v > 0 ? "+" : "") + fmtNum(v) : fmtM(v));
  // What the ranked figure is called in headers: "VA", or "Share".
  const mUnit = shareMode ? "" : " VA";
  // G and MPG beside the ranked figure. A 2-point distance is ranked over the
  // games its zones cover — on a row tonight's games have moved, the last
  // bake's, not the live "8+" — so its board says so; FT, 3PT and the merged
  // 2PT are box-score readings and carry the live G.
  const rowGames = (r) => (selSeg?.games ? (r.zoneGp ?? selSeg.games(r)) : r.gp);
  const rowMinutes = (r) => (selSeg?.minutes ? (r.zoneMp ?? selSeg.minutes(r)) : r.mp);
  const mpg = (r) => fmtNum((rowMinutes(r) || 0) / (rowGames(r) || 1), 1);

  // Trend bars: one bar per season, diverging from a shared zero baseline.
  // Both reference values join the scale (not just the one showing), so
  // flipping the legend moves the line without rescaling every bar.
  const ms = [...d.mine.map((x) => x.m), ...(shareRef ? [shareRef.all, shareRef.roleV ?? 0] : [])];
  const tLo = Math.min(0, ...ms), tHi = Math.max(0, ...ms);
  const tSpan = (tHi - tLo) || 1;
  // Reserve a top band so a rank badge floats ABOVE its bar instead of being
  // clamped down onto it: the plot is squeezed into the lower (100 − HEAD_PCT)%
  // and the tallest bar tops out at HEAD_PCT, leaving room for the "#N" chip.
  const HEAD_PCT = 16;
  const plotScale = (100 - HEAD_PCT) / 100;
  const zeroPct = HEAD_PCT + (tHi / tSpan) * 100 * plotScale; // baseline offset from the top
  const curIdx = d.mine.findIndex((x) => x.season === seasonKey);
  // "2000-01" -> ’01 (season's end year)
  const yearTag = (season) => `’${season.slice(5)}`;

  // Trend bars navigate only when the parent handed the card a navigation
  // handler — the same context.onNavigateToPlayer the compare chip uses. The
  // bar for the season you're already reading isn't a target; when the card is
  // focused on another player, though, every one of THEIR seasons is elsewhere,
  // current one included.
  const canGoSeason = !!context?.onNavigateToPlayer;
  const goToSeason = (x) => {
    const target = {
      season: x.season,
      team: x.team || (focused ? p.team : null) || null,
      name: self.name,
      slug: self.slug || null,
    };
    // The season it opens lands with this card open as it is now: same
    // category, same picked stat (or none), same /G and board settings.
    handOffCard(target, { cat: catKey, seg: selectedSeg, twoMerged, perGame, boardMode });
    context.onNavigateToPlayer(target);
  };
  // Never leave a bar armed after the chart underneath it has changed.
  useEffect(() => {
    seasonGo.disarm();
  }, [seasonGo.disarm, self.name, self.slug, catKey, seasonKey, perGame, selectedSeg, focused]);

  // Card owner identity, for the "tapped the owner's own row → go back" check.
  const ownerRow = { name: ownerSelf?.name, slug: ownerSelf?.slug || null };
  const rowGrid = "grid grid-cols-[1.4rem_1fr_1.4rem_2rem_2.9rem_3.6rem] gap-x-1 items-center px-1 py-[2px] tabular-nums";
  // The all-time pool runs to five figures, and a fixed rank track lets
  // "19040" run straight into the name beside it. Size the track to the
  // longest rank the board actually prints — shared by every row, so the
  // names stay flush with each other whatever the widths work out to.
  const allRankChars = Math.max(1, ...(d?.board || []).map((x) => String(x.rank).length));
  // ~0.36rem a digit at this size plus a constant of slack, which lands on the
  // stock 1.4rem for the three-digit ranks the season boards print and grows
  // from there, so short ranks look exactly as they always have.
  const allRowGrid = { gridTemplateColumns: `${Math.max(1.4, allRankChars * 0.36 + 0.3).toFixed(2)}rem 1fr 2.9rem` };
  // A made/attempted label puts its FG% on a line of its own, short or not,
  // so every row of the column breaks in the same place.
  // The stat column's header already names the unit ("DRB/36"), so a cell
  // that repeats it ("12.6 DRB/36") shows only the number. The repeat made a
  // three- or four-figure rate wrap onto a second line on a phone.
  const colUnit = ` ${shareMode ? "Att" : metricLabel}${rateUnit}`;
  const dropColUnit = (label) =>
    typeof label === "string" && label.toLowerCase().endsWith(colUnit.toLowerCase()) && label.length > colUnit.length
      ? label.slice(0, -colUnit.length)
      : label;
  const twoLine = (label) => {
    const at = typeof label === "string" ? label.lastIndexOf(" (") : -1;
    return at > 0 ? <>{label.slice(0, at)}<br />{label.slice(at + 1)}</> : label;
  };
  const Row = ({ rank, r, m, isSelf }) => {
    const cells = (
      <>
        <span className="text-right text-[9px] opacity-70">{fmtNum(rank)}</span>
        {/* First initial + surname ("S. Gilgeous-Alexander"). The name column
            is the only elastic one in a six-column row, and full given names
            were truncating mid-word on a phone; the initial still separates
            same-surname players. Full names stay in the aria-label below. */}
        <span className="truncate text-[10px] font-medium" title={r.name}>{compName(r.name)}</span>
        <span className="text-right text-[9px]">{fmtG(rowGames(r))}</span>
        <span className="text-right text-[9px]">{mpg(r)}</span>
        <span className={`text-right text-[10px] font-semibold ${!isSelf && m < 0 ? "text-red-600" : ""}`}>{fmtM(m)}</span>
        <span className={`text-right text-[9px] ${isSelf ? "text-stone-200" : "text-stone-500"}`}>{twoLine(dropColUnit(selSeg ? segRateLabel(r) : CAT_SHOOTING[catKey] ? maLabel(...CAT_SHOOTING[catKey](r), r) : catRateLabel(r, catKey, rateKind)))}</span>
      </>
    );
    // Armed by the Player header: every row, the card's own included, opens
    // that player's career in Explore's By Player with this season drilled in.
    if (nameArmed && goToPlayer) {
      return (
        <button
          type="button"
          onClick={() => {
            setNameArmed(false);
            goToPlayer({ name: r.name, slug: r.slug || null, season: r.season || seasonKey, scope: context.scope });
          }}
          aria-label={`Open ${r.name} in By Player`}
          className={`${rowGrid} w-full text-left rounded-sm cursor-pointer underline decoration-dotted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500 ${isSelf ? "bg-stone-800 text-white" : "text-stone-900 hover:bg-stone-100"}`}
        >
          {cells}
        </button>
      );
    }
    // The player the card is currently about is marked, not a link to itself.
    if (isSelf) {
      return <div className={`${rowGrid} bg-stone-800 text-white rounded-sm`} aria-current="true">{cells}</div>;
    }
    // Every other row re-points the card at that player; tapping the owner's
    // own row (visible when focused on someone ranked near them) goes back.
    const isOwner = samePlayer(r, ownerRow);
    return (
      <button
        type="button"
        onClick={() => setFocusRow(isOwner ? null : r)}
        aria-label={`Show ${r.name}, ranked #${fmtNum(rank)}, ${metricLabel}${shareMode ? "" : " value added"} ${fmtM(m)}`}
        className={`${rowGrid} w-full text-left text-stone-600 rounded-sm cursor-pointer hover:bg-stone-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500`}
      >
        {cells}
      </button>
    );
  };

  // Compact per-game toggle shown in the by-season header. Flips the whole
  // card between total and per-game category VA (sorts, ranks, percentile,
  // all-time, trend, and shown values). The same control the compare panel
  // carries — see PerGameToggle.
  const gToggle = (
    <PerGameToggle
      perGame={perGame}
      unit={rateMode === "per36" ? "/36" : "/G"}
      onToggle={() => setPerGame((v) => !v)}
      title={perGame ? "Ranking and values shown per game — tap for season totals" : "Rank and show values per game instead of season totals"}
    />
  );

  return (
    <div
      className="my-1.5 px-2 py-2 bg-white border border-stone-200 rounded text-[10px] space-y-3"
      role="group"
      aria-label={`${self.name}, ${seasonKey} — ${metricLabel} value added context`}
    >
      {/* Whose card this is. Pinned at the top so it stays unambiguous even
          after tapping another player's row in the season leaderboard below
          re-points every view at them; the ← control returns to the owner. */}
      <div className="flex items-center gap-1.5">
        {p.team && (() => {
          const tc = teamColor(p.team);
          return (
            <span
              className="shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 py-0.5 rounded-sm border"
              style={{ backgroundColor: withAlpha(tc, 0.14), color: teamInk(p.team), borderColor: withAlpha(tc, 0.4) }}
            >{p.team}</span>
          );
        })()}
        <span className="font-bold text-stone-900 text-[11px] truncate">{self.name}</span>
        <span className="shrink-0 text-stone-400 text-[9px] tabular-nums">{seasonKey}</span>
        {/* A season's regular-season games, read on the team he played for
            (a single team — a traded player's TOT/2TM row has none to open).
            Only on the card's own player: re-pointed at another, the header
            has the ← back control instead, and both won't fit. */}
        {goToRecentGames && !focused && context.scope !== "playoffs" && /^[A-Z]{2,4}$/.test(p.team || "") && p.team !== "TOT" && (
          <span className="ml-auto order-last shrink-0 inline-flex">
            {recentGo.isArmed() ? (
              <button
                ref={recentGo.goRef}
                type="button"
                onClick={() => recentGo.confirm(() => goToRecentGames({ season: seasonKey, team: p.team, name: self.name, recent: true, cat: recentCat(catKey, selectedSeg, focusCat) }))}
                aria-label={`Open ${self.name}'s recent ${seasonKey} games`}
                className="text-[9px] font-semibold inline-flex items-center gap-0.5 rounded-sm bg-stone-900 text-white px-1.5 py-[1px] hover:brightness-125 touch-manipulation"
              >
                Go
              </button>
            ) : (
              <button
                type="button"
                onClick={() => recentGo.arm()}
                aria-label={`${self.name}'s recent ${seasonKey} games — tap, then Go`}
                className="text-[8px] tracking-wider text-stone-500 whitespace-nowrap hover:text-stone-900 rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500 touch-manipulation"
              >
                recent games <span aria-hidden>→</span>
              </button>
            )}
          </span>
        )}
        {focused && (
          <button
            type="button"
            onClick={() => setFocusRow(null)}
            aria-label={`Back to ${ownerSelf.name}`}
            className="ml-auto shrink-0 inline-flex items-center gap-0.5 normal-case tracking-normal text-[9px] font-semibold text-stone-500 hover:text-stone-900 border border-stone-300 rounded-sm px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500"
          >
            <span aria-hidden>←</span> {shortName(ownerSelf.name)}
          </button>
        )}
      </div>

      {/* View 1 — rank + mini leaderboard */}
      <div>
        <div className="flex items-baseline justify-between gap-2 mb-1">
          {/* The header jumps the card to the pool's #1 (same re-point a row
              tap does — the ← control still returns to the owner). Whoever is
              #1 reads "Leaders"; anyone else, "Rankings". */}
          {d.rank === 1 ? (
            <span className="uppercase tracking-wider text-[9px] text-stone-400 min-w-0">{metricLabel} Leaders ({scopeTitle})</span>
          ) : (
            <button
              type="button"
              disabled={!d.top}
              onClick={() => setFocusRow(samePlayer(d.top, ownerRow) ? null : d.top)}
              aria-label={`Show the ${scopeTitle} ${metricLabel} leader${d.top ? `, ${d.top.name}` : ""}`}
              className="uppercase tracking-wider text-[9px] text-stone-400 min-w-0 text-left rounded-sm hover:text-stone-700 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500"
            >{metricLabel} Rankings ({scopeTitle})</button>
          )}
          <span className="shrink-0 whitespace-nowrap text-stone-800 font-bold">#{fmtNum(d.rank)}<span className="text-stone-400 font-normal"> of {fmtNum(d.N)}</span></span>
        </div>
        <div className="grid grid-cols-[1.4rem_1fr_1.4rem_2rem_2.9rem_3.6rem] gap-x-1 px-1 pb-0.5 text-[8px] uppercase tracking-wider text-stone-400 border-b border-stone-100">
          <span className="text-right">#</span><PlayerHeader armed={nameArmed} onArm={() => setNameArmed((v) => !v)} /><span className="text-right">G</span><span className="text-right">MPG</span><span className="text-right">{shareMode ? "Dist." : "VA"}</span><button
            type="button"
            onClick={() => setPerGame((v) => !v)}
            aria-pressed={perGame}
            title={perGame ? `Shown ${rateMode === "per36" ? "per 36" : "per game"} — tap for totals` : `Shown as totals — tap for ${rateMode === "per36" ? "per 36" : "per game"}`}
            className="text-right uppercase tracking-wider whitespace-nowrap rounded-sm cursor-pointer hover:text-stone-700 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500"
          >{shareMode ? "Att" : metricLabel}{rateUnit}</button>
        </div>
        {d.win.map((x) => (
          <Render fn={Row} key={x.rank} rank={x.rank} r={x.r} m={x.m} isSelf={x.rank === d.rank} />
        ))}
        {/* Fixed two-line height so toggling total↔per-game (which reflows
            "total"/"per-game" across the line break) never shifts the page. */}
        <div className="text-[8px] italic text-stone-400 mt-0.5 px-1 leading-[1.3] min-h-[2.6em]">{shareMode ? `Share of attempts ${SHARE_SOURCE[selSeg.zone] || `from ${selSeg.sub}`}` : `${rateKind === "total" ? "Total" : "Per-game"} value added ${vaSource(selSeg ? (selSeg.cat || selSeg.sub) : catKey)}`} among players with {d.attFloor ? `${d.attFloor}+ ${shareMode ? (catKey === "2-Pointers" ? "2PA" : "shots") : ATT_NOUN[selSeg ? (selSeg.cat || selSeg.key) : catKey] || "attempts"}` : `${d.floor}+ G`}{rateKind === "per36" && !shareMode && !selSeg?.scaleFree ? " • stats per 36" : ""} • tap a player for more</div>
      </div>

      {/* View 2 — the split row. Every Basic group card fans its total out into
          one value-added bar per component so the reader sees WHERE the value
          comes from: Scoring by shot distance (FT · four 2-point zones · 3PT,
          or its four scoring categories when the season has no shot-location
          bake), Passing into AST/TOV, Rebounding into DRB/ORB, Defense into
          BLK/STL (+ D Rating on VA+). Each bar is a value-added distribution
          strip headlined by the player's own rate. A single category has
          nothing to split — apart from 2-Pointers, which still divides into its
          four distances — so those cards skip the section. */}
      {segData && (
        <div className="border-t border-stone-100 pt-2">
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <span className="uppercase tracking-wider text-[9px] text-stone-400 truncate">{segHeading}</span>
            <div className="shrink-0 flex items-baseline gap-2">
              {segTotals && (segTotals.total != null ? (
                <span
                  className="uppercase tracking-wider text-[8px] text-stone-400 whitespace-nowrap"
                  title={`${catKey} value added${perGame ? " per game" : ""} — the bars below, summed`}
                >
                  Total <span className={`text-[9px] font-bold tabular-nums ${segTotals.total > 0.05 ? "text-green-600" : segTotals.total < -0.05 ? "text-red-600" : "text-stone-500"}`}>{sgn(segTotals.total)}</span>
                </span>
              ) : (
                // Both totals SELECT, the same way a distance bar does: the
                // whole card — season leaderboard, all-time board, trend —
                // re-ranks the league on that reading. Same pressed styling
                // the bars wear, so it's clear they're the same control.
                <>
                  {(twoMerged
                    ? [{ key: "eff", label: "Eff", v: segTotals.efficiency, title: `Efficiency — 3-point + 2-point + free-throw value added${perGame ? " per game" : ""}, the three bars below summed (2-pointers against the league 2P%)` }]
                    : [{ key: "impact", label: "Impact", v: segTotals.impact, title: `Relative impact — the six shot-distance values below, summed${perGame ? " (per game)" : ""}` }]
                  ).map((t) => {
                    const isSel = selectedSeg === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => setSelectedSeg(isSel ? null : t.key)}
                        aria-pressed={isSel}
                        title={`${t.title} — tap to rank the card on it`}
                        className={`uppercase tracking-wider text-[8px] whitespace-nowrap rounded px-1 -mx-0.5 py-0.5 -my-0.5 transition-colors ${isSel ? "bg-stone-200 ring-1 ring-stone-800 text-stone-700" : "text-stone-400 hover:bg-stone-100"}`}
                      >
                        {t.label} <span className={`text-[9px] font-bold tabular-nums ${t.v > 0.05 ? "text-green-600" : t.v < -0.05 ? "text-red-600" : "text-stone-500"}`}>{sgn(t.v)}</span>
                      </button>
                    );
                  })}
                </>
              ))}
              {selSeg && (
                <button
                  type="button"
                  onClick={() => setSelectedSeg(null)}
                  className="normal-case tracking-normal text-[9px] text-stone-400 hover:text-stone-700"
                >
                  {metricLabel} ✕
                </button>
              )}
            </div>
          </div>
          {effScatter ? (
            <ScatterSplit
              key={`${catKey}:effimpact:${self.slug || self.name}`}
              scatter={effScatter.plot}
              segData={effScatter.chips}
              height={SCATTER_H}
              xi={0}
              yi={1}
              selIdx={-1}
              selectedSeg={selectedSeg}
              onSelect={(k) => setSelectedSeg(selectedSeg === k ? null : k)}
              onPickPlayer={(r) => setFocusRow(samePlayer(r, ownerRow) ? null : r)}
              sgn={sgn}
              name={self.name}
              quadrants={["Difficult Shotmaking", "Taking and Making", "Shooting and Missing", "Efficient Shot Diet"]}
            />
          ) : scatter ? (
            <ScatterSplit
              key={`${catKey}:${selectedSeg || ""}:${self.slug || self.name}`}
              scatter={scatter}
              segData={segData}
              height={SCATTER_H}
              xi={xi}
              yi={yi}
              selIdx={selIdx}
              selectedSeg={selectedSeg}
              onSelect={(k) => setSelectedSeg(selectedSeg === k ? null : k)}
              onPickPlayer={(r) => setFocusRow(samePlayer(r, ownerRow) ? null : r)}
              sgn={sgn}
              name={self.name}
              refLine={teamRefLine}
            />
          ) : (
          <>
          {/* Section headers spanning their bars: FT · 2-Pointers (×4) · 3PT.
              Only the six-bar Scoring card needs them — every other split is
              all one section, so its per-bar sub-labels are enough. */}
          {/* The "2-Pointers" header is a toggle: four distances (each vs its
              zone FG%, summing to Impact) ↔ one 2PT bar (vs the league 2P%,
              summing to Eff). */}
          {showZones && catKey !== "2-Pointers" && (
            <div className={`grid ${twoMerged ? "grid-cols-3 mx-auto" : "grid-cols-6"} gap-1 text-[7px] uppercase tracking-wider text-stone-400`} style={twoMerged ? { maxWidth: "84%" } : undefined}>
              <div className="col-span-1 text-center">FT</div>
              <button
                type="button"
                onClick={() => {
                  // A selected distance (or the total being swapped out)
                  // doesn't survive the regroup — drop it.
                  if (selectedSeg && !["ft", "tp", "share:ft", "share:tp"].includes(selectedSeg)) setSelectedSeg(null);
                  setTwoMerged(!twoMerged);
                }}
                aria-pressed={twoMerged}
                title={twoMerged
                  ? "One 2-point bar against the league 2P% (bars sum to Eff) — tap to split it by distance (bars sum to Impact)"
                  : "Four 2-point distances, each against its zone FG% (bars sum to Impact) — tap to merge them into one bar against the league 2P% (bars sum to Eff)"}
                className={`${twoMerged ? "col-span-1" : "col-span-4"} text-center uppercase tracking-wider border-x border-stone-200 rounded-sm hover:bg-stone-100 hover:text-stone-700`}
              >2-Pointers</button>
              <div className="col-span-1 text-center">3PT</div>
            </div>
          )}
          {/* One equal column per bar (2 to 6). A two- or three-bar split gets
              its columns capped near the width the six-bar shooting card uses
              and the row centered, so an AST/TOV pair reads as the same chart
              rather than two lonely strips stretched across the card. */}
          <div
            className="grid gap-1 items-start mt-1 mx-auto"
            style={{
              gridTemplateColumns: `repeat(${segData.length}, minmax(0, 1fr))`,
              maxWidth: segData.length < 4 ? `${segData.length * 28}%` : undefined,
            }}
          >
            {segData.map((seg, segIdx) => {
              const { lim } = barScale;
              // Height on the shared scale, as a percent of the whole strip.
              const medPos = Math.max(0, Math.min(100, 50 + (seg.med / lim) * 50));
              // Collapse a value that rounds to zero to a clean +0.00 so a
              // sliver-negative zone doesn't read as a red "-0.00".
              const selfShown = Math.abs(seg.selfV) < 0.005 ? 0 : seg.selfV;
              const barH = Math.min(50, (Math.abs(selfShown) / lim) * 50);
              // Value-added color band: green above +0.05, red below −0.05,
              // grey in the neutral middle.
              const vaColor = selfShown > 0.05 ? "text-green-600" : selfShown < -0.05 ? "text-red-600" : "text-stone-400";
              const barFill = selfShown > 0.05 ? "bg-green-600" : selfShown < -0.05 ? "bg-red-600" : "bg-stone-400";
              const isSel = selectedSeg === seg.key;
              return (
                <div
                  key={seg.key}
                  onClick={() => setSelectedSeg(isSel ? null : seg.key)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedSeg(isSel ? null : seg.key); } }}
                  aria-pressed={isSel}
                  title={`${seg.cat || seg.sub}${seg.dist ? ` (${seg.dist})` : ""} — filter the card to this ${seg.group ? "distance" : "stat"}`}
                  className={`flex flex-col items-center min-w-0 cursor-pointer rounded py-1 -my-1 transition-colors ${isSel ? "bg-stone-200 ring-1 ring-stone-800" : "hover:bg-stone-100"}`}
                >
                  {/* The player's own rate at this component — FG% for a shot
                      distance or a shooting category, the counting rate (on the
                      Per 36 / Per G toggle, falling back to the /G toggle's
                      season total under Per G) otherwise. */}
                  <span className="text-[10px] font-bold text-stone-800 tabular-nums leading-none">{seg.head == null ? "–" : seg.head}</span>
                  {/* Value-added bar on the row's shared scale: zero (league
                      average) across the middle, green up / red down to the
                      player's value, over a grey heatmap of where the rest of
                      the field landed at this distance, with a short tick at
                      the field median. -mx-0.5 bridges the grid gap so the
                      zero line runs unbroken across the row. */}
                  <div className="relative self-stretch -mx-0.5 h-24 my-1.5">
                    <svg className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-6 h-full" viewBox={`0 0 1 ${HEAT_BINS}`} preserveAspectRatio="none" aria-hidden="true">
                      {barScale.bins[segIdx].map((c, i) => c > 0 && (
                        <rect key={i} x="0" y={HEAT_BINS - 1 - i} width="1" height="1.02" className="fill-stone-500" fillOpacity={0.55 * Math.sqrt(c / barScale.peak)} />
                      ))}
                    </svg>
                    {/* Whole-point grid lines, under the bar and fainter
                        than the zero line, dotted like a newspaper chart's
                        rules. Same -mx-0.5 bridge, so they run unbroken. */}
                    {barScale.grid.map((v) => (
                      <div key={v} className="absolute inset-x-0 border-t border-dotted border-stone-300" style={{ bottom: `${50 + (v / barScale.lim) * 50}%` }} title={`${v > 0 ? "+" : "−"}${Math.abs(v)} pt`} />
                    ))}
                    <div className="absolute inset-x-0 top-1/2 h-px bg-stone-400" title="league average" />
                    <div className="absolute left-1/2 -translate-x-1/2 w-6 h-px bg-stone-600/70 translate-y-1/2" style={{ bottom: `${medPos}%` }} title="field median" />
                    <div
                      className={`absolute left-1/2 -translate-x-1/2 w-2.5 ${barFill} ${selfShown >= 0 ? "rounded-t-sm" : "rounded-b-sm"}`}
                      style={selfShown >= 0 ? { bottom: "50%", height: `${barH}%` } : { top: "50%", height: `${barH}%` }}
                    />
                  </div>
                  <span className={`text-[8px] tabular-nums font-semibold leading-none ${vaColor}`}>{sgn(selfShown)}</span>
                  <span className="mt-0.5 text-[7px] uppercase tracking-wide text-stone-400 leading-tight text-center">{seg.sub}{seg.headUnit || ""}</span>
                  {/* The distance the nickname stands for, so "Float" doesn't
                      have to be decoded. Sized down and untracked so the
                      longest range ("16 ft-3PT") clears a sixth of the row. */}
                  {seg.dist && (
                    <span className="text-[7px] uppercase text-stone-400 leading-tight text-center tabular-nums">{seg.dist}</span>
                  )}
                </div>
              );
            })}
          </div>
          {/* Shot distribution — where the player's attempts come from, one
              greyscale disc per distance column, sized by that distance's
              share of his attempts (FTA ÷ 2.2 counted as attempts) relative to his
              busiest distance, with the share itself as a dark pie slice
              pointing straight up. */}
          {showZones && (() => {
            // FTA ÷ 2.2 ≈ trips to the line, so free throws count as the
            // shooting chances they are rather than double-counting and-ones
            // and two-shot fouls.
            // Each disc reads the same share its ranking does (SHARE_SEGMENTS),
            // and the six sum to 100%.
            const shareOf = (seg) => SHARE_SEGMENTS?.find((x) => x.key === `share:${seg.key}`);
            const atts = segData.map((seg) => shareOf(seg)?.num(selfRow) || 0);
            const shares = segData.map((seg) => shareOf(seg)?.val(selfRow) || 0);
            if (!shares.some((v) => v > 0)) return null;
            const peak = Math.max(...shares);
            // Whole-number labels rounded together (largest remainder), so the
            // six printed percentages add up to 100 like the shares do.
            const labels = (() => {
              const raw = shares.map((v) => v * 100);
              const out = raw.map(Math.floor);
              let left = Math.round(raw.reduce((t, v) => t + v, 0)) - out.reduce((t, v) => t + v, 0);
              for (const i of raw.map((v, j) => j).sort((x, y) => (raw[y] - out[y]) - (raw[x] - out[x]))) {
                if (left <= 0) break;
                out[i] += 1; left -= 1;
              }
              return out;
            })();
            // A 2-point distance splits tonight's 2PA by the last bake's
            // zones while tonight's games have moved the row, so it carries a "~".
            const stale = (seg) => !!seg.games && (selfRow.gp || 0) > seg.games(selfRow);
            return (
              <div className="mt-2 border-t border-stone-100 pt-1.5">
                <div className="uppercase tracking-wider text-[8px] text-stone-400 px-1">Shot distribution</div>
                <svg width="0" height="0" aria-hidden="true" focusable="false" className="absolute">
                  <defs>
                    <filter id={`${blobId}-soft`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="12" /></filter>
                    <filter id={`${blobId}-slice`} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" /></filter>
                  </defs>
                </svg>
                <div
                  className="grid gap-1 items-center mt-1 mx-auto"
                  style={{
                    gridTemplateColumns: `repeat(${segData.length}, minmax(0, 1fr))`,
                    maxWidth: segData.length < 4 ? `${segData.length * 28}%` : undefined,
                  }}
                >
                  {segData.map((seg, i) => {
                    const share = shares[i];
                    const rel = peak > 0 ? share / peak : 0;
                    return (
                      <button
                        key={seg.key}
                        type="button"
                        onClick={() => setSelectedSeg(selectedSeg === `share:${seg.key}` ? null : `share:${seg.key}`)}
                        aria-pressed={selectedSeg === `share:${seg.key}`}
                        title={`${seg.sub}: ${fmtNum(atts[i])} ${seg.key === "ft" ? "trips (FTA ÷ 2.2)" : "attempts"} (${labels[i]}%) — tap to rank the card on this share of shots`}
                        className={`flex flex-col items-center min-w-0 rounded pb-1 transition-colors ${selectedSeg === `share:${seg.key}` ? "bg-stone-200 ring-1 ring-stone-800" : "hover:bg-stone-100"}`}
                      >
                        <div className="relative h-12 w-full flex items-center justify-center">
                          {share > 0 && (() => {
                            // Pie slice of the share, centred on straight up:
                            // 50% is the top semicircle. Disc size still
                            // scales with the share, relative to the busiest.
                            const d = Math.max(6, 36 * Math.sqrt(rel));
                            const th = Math.min(share, 0.9999) * 2 * Math.PI;
                            const x0 = 50 - 50 * Math.sin(th / 2), x1 = 50 + 50 * Math.sin(th / 2);
                            const y = 50 - 50 * Math.cos(th / 2);
                            return (
                              // Padded viewBox so the blur feathers out past
                              // the disc instead of clipping at its edge.
                              <svg width={d * 1.4} height={d * 1.4} viewBox="-20 -20 140 140" aria-hidden="true" className="overflow-visible">
                                <circle cx="50" cy="50" r="50" className="fill-stone-300" fillOpacity="0.7" filter={`url(#${blobId}-soft)`} />
                                <path d={`M50 50 L${x0} ${y} A50 50 0 ${th > Math.PI ? 1 : 0} 1 ${x1} ${y} Z`} className="fill-stone-700" fillOpacity={0.55 + 0.4 * rel} filter={`url(#${blobId}-slice)`} />
                              </svg>
                            );
                          })()}
                        </div>
                        <span className="text-[8px] tabular-nums text-stone-500 leading-none">{stale(seg) ? "~" : ""}{labels[i]}%</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          </>
          )}
          {effScatter && <div className="text-[8px] italic text-stone-400 mt-1.5 px-1 leading-[1.3] truncate" title={`Impact above Exp = Impact minus the Impact a straight-line fit on Eff predicts across this field (Impact ≈ ${fmtNum(effScatter.fit.icpt, 2)} + ${fmtNum(effScatter.fit.slope, 2)} × Eff), ${perGame ? "per game" : "season totals"}`}>
            {`${shortName(self.name)} in black · ↑ Impact beyond what his Eff predicts · tap a dot to open a player`}
          </div>}
          {scatter && !effScatter && <div className="text-[8px] italic text-stone-400 mt-1.5 px-1 leading-[1.3]">
            {`Every ${scopeNoun} player with ${d.floor}+ G in grey, ${shortName(self.name)} in black • line = league baseline${teamRefLine ? ` • dashed = ${teamRefLine.team || "team"} defense (${teamRefLine.drtg})` : ""} • tap a dot to open a player, ${selIdx >= 0 ? "the stat again to go back" : "a stat to filter"}`}
          </div>}
        </div>
      )}

      {/* View 4 — the all-time board: single seasons, or whole careers. Always
          the top three plus the player's own neighbourhood of the ranking. */}
      {!seasonOnly && <div className="border-t border-stone-100 pt-2">
        <div className="flex items-baseline justify-between gap-1.5 mb-1">
          <span className="uppercase tracking-wider text-[9px] text-stone-400 min-w-0 truncate">All-time {metricLabel}{mUnit}</span>
          <div className="shrink-0 flex items-baseline gap-1.5">
            <button
              type="button"
              onClick={() => setBoardMode(careerBoard ? "seasons" : "careers")}
              aria-pressed={careerBoard}
              title={careerBoard
                ? `Ranking whole careers, ${perGame ? "career value added per career game" : "every season summed"} — tap to rank single ${scopeNoun} seasons instead`
                : `Ranking single ${scopeNoun} seasons — tap to rank whole careers instead`}
              className={`shrink-0 text-[8px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-sm border transition-colors ${careerBoard ? "bg-stone-800 text-stone-100 border-stone-800" : "bg-white text-stone-500 border-stone-300 hover:text-stone-700"}`}
            >
              {careerBoard ? "Careers" : "Seasons"}
            </button>
            <span className="whitespace-nowrap text-stone-800 font-bold">{d.allRank > 0 ? `#${fmtNum(d.allRank)}` : "–"}<span className="text-stone-400 font-normal"> of {fmtNum(d.allN)}</span></span>
          </div>
        </div>
        {d.board.map((x) => (
          <React.Fragment key={x.rank}>
            {/* The ranks jumped to get here. */}
            {x.gap && <div className="text-center text-stone-300 leading-none">⋯</div>}
            <div
              style={allRowGrid}
              aria-current={x.isSelf ? "true" : undefined}
              className={`grid gap-x-1 items-center px-1 py-[2px] tabular-nums ${x.isSelf ? "bg-stone-800 text-white rounded-sm" : "text-stone-600"}`}
            >
              <span className="text-right text-[9px] opacity-70">{fmtNum(x.rank)}</span>
              <span className="truncate text-[10px]" title={x.r.name}>{compName(x.r.name)} <span className="opacity-60">{careerBoard ? careerSpan(x.r) : x.r.season}</span></span>
              <span className="text-right text-[10px] font-semibold">{boardSgn(x.m)}</span>
            </div>
          </React.Fragment>
        ))}
        <div className="text-[8px] italic text-stone-400 mt-0.5 px-1">
          {careerBoard
            ? `Across ${d.attFloor ? `${d.allN} qualified ${scopeNoun} careers, attempts ≥ each season’s most G, summed —` : `all ${d.allN} indexed ${scopeNoun} careers (≥${d.careerFloor} G),`} ${shareMode ? "every season's attempts pooled" : perGame ? "value added per career game" : "every season summed"}${selSeg?.eraNote || ""}.`
            : `Across ${d.attFloor ? `${d.allN} qualified ${scopeNoun} player seasons, attempts ≥ ${d.attLo === d.attHi ? d.attLo : `${d.attLo}–${d.attHi}`}` : `all ${d.allN} indexed ${scopeNoun} seasons (≥${d.floorA} G)`}${d.partialSelf ? `, with ${shortName(self.name)}’s ${seasonKey} so far ranked against them` : ""}${selSeg?.eraNote || ""}.`}
        </div>
      </div>}

      {/* View 6 — trend across this player's seasons, one labeled bar each */}
      {!seasonOnly && <div className="border-t border-stone-100 pt-2">
        {/* Second /G toggle, in sync with the first, so it's clear the
            by-season bars respond to it too. Extra bottom margin keeps a
            constant gap under the button so a full-height bar never crowds it. */}
        <div className="flex items-center justify-between mb-3">
          <span className="uppercase tracking-wider text-[9px] text-stone-400 min-w-0 truncate">{metricLabel}{mUnit} by season</span>
          <span className="flex items-center gap-2 shrink-0">
            {shareRef && (
              // Legend for the dotted line, doubling as its switch: tap to
              // narrow the average to the player's role group and back.
              <button
                type="button"
                onClick={() => shareRef.role && setRefByRole((v) => !v)}
                disabled={!shareRef.role}
                aria-pressed={refOnRole}
                title={shareRef.role
                  ? (refOnRole
                    ? `League ${metricLabel} among ${ROLE_LABEL[shareRef.role]}, ${shareRef.span} — tap for the whole league`
                    : `League ${metricLabel}, ${shareRef.span} — tap for ${ROLE_LABEL[shareRef.role]} only`)
                  : `League ${metricLabel}, ${shareRef.span}`}
                className="inline-flex items-center gap-1 text-[9px] text-stone-500 tabular-nums whitespace-nowrap touch-manipulation enabled:hover:text-stone-800 disabled:cursor-default"
              >
                <span aria-hidden className="inline-block w-3 border-t-[1.5px] border-dotted border-stone-900" />
                <span>lg. avg{refOnRole ? `: ${ROLE_LABEL[shareRef.role]}` : ""}</span>
              </button>
            )}
            {gToggle}
          </span>
        </div>
        {d.mine.length === 0 ? (
          <div className="text-[9px] italic text-stone-400 px-1">No seasons on record.</div>
        ) : (
          <>
            {/* justify-start + a 10%-of-graph cap on each column keeps a
                one-to-three-season career from ballooning into a few enormous
                bars; a full career still packs tightly under the cap. */}
            <div ref={trendRowRef} className="flex items-stretch justify-start gap-[2px] h-20 px-1">
              {d.mine.map((x, i) => {
                const hPct = (Math.abs(x.m) / tSpan) * 100 * plotScale;
                const topPct = x.m >= 0 ? zeroPct - hPct : zeroPct;
                // Top-9-in-the-league season: flag its rank just above the bar.
                const topRank = x.poolN > 0 && x.rank <= 9 ? x.rank : null;
                // Where you already are — marked, not a link to itself.
                const isHere = !focused && x.season === seasonKey;
                const navigable = canGoSeason && !isHere;
                const isArmed = seasonGo.isArmed(x.season);
                // ‹ › stepping: only to bars that could be armed themselves.
                const armable = (y) => canGoSeason && !(!focused && y.season === seasonKey);
                let prevX = null, nextX = null;
                if (isArmed) {
                  for (let j = i - 1; j >= 0; j--) if (armable(d.mine[j])) { prevX = d.mine[j]; break; }
                  for (let j = i + 1; j < d.mine.length; j++) if (armable(d.mine[j])) { nextX = d.mine[j]; break; }
                }
                const rateLine = isArmed && x.row
                  ? (selSeg ? selSeg.rate(x.row, x.lgaS, x.season)
                    : CAT_SHOOTING[catKey] ? maLabel(...CAT_SHOOTING[catKey](x.row), x.row)
                    : catRateLabel(x.row, catKey, rateKind))
                  : null;
                const stepBtn = (target, dir) => (
                  <button
                    type="button"
                    disabled={!target}
                    onClick={() => target && seasonGo.arm(target.season)}
                    aria-label={target ? `${dir < 0 ? "Previous" : "Next"} season: ${target.season}` : `No ${dir < 0 ? "earlier" : "later"} season`}
                    className={`self-stretch flex items-center px-[1px] text-[11px] font-bold leading-none touch-manipulation ${target ? "text-stone-900 hover:brightness-150 cursor-pointer" : "text-stone-400/60 cursor-default"}`}
                  >
                    <span aria-hidden>{dir < 0 ? "‹" : "›"}</span>
                  </button>
                );
                return (
                  <div key={x.season} className="flex-1 relative min-w-0" style={{ maxWidth: "10%" }} title={`${x.season}: ${fmtM(x.m)}${topRank ? ` · #${topRank} in league` : ""}${navigable ? " · tap to open" : ""}`}>
                    <div className="absolute inset-x-0 h-px bg-stone-200" style={{ top: `${zeroPct}%` }} />
                    <div
                      className="absolute inset-x-[12%]"
                      style={{ top: `${topPct}%`, height: `${Math.max(hPct, 1)}%`, backgroundColor: i === curIdx ? "#1c1917" : "#a8a29e" }}
                    />
                    {refV != null && (
                      // League-average reference, one segment per column (the
                      // 2px gutters between columns read as more dots). Drawn
                      // over the bar: black dots, except white where the line
                      // crosses the current season's black bar itself (not
                      // its side margins, nor the white above a shorter bar).
                      (() => {
                        const top = `${zeroPct - (Math.abs(refV) / tSpan) * 100 * plotScale}%`;
                        const seg = (style, color) => (
                          <div aria-hidden className="absolute border-t-[1.5px] border-dotted pointer-events-none" style={{ top, borderColor: color, ...style }} />
                        );
                        if (!(i === curIdx && refV <= x.m)) return seg({ left: -1, right: -1 }, "#1c1917");
                        return (
                          <>
                            {seg({ left: -1, width: "calc(12% + 1px)" }, "#1c1917")}
                            {seg({ left: "12%", right: "12%" }, "#ffffff")}
                            {seg({ right: -1, width: "calc(12% + 1px)" }, "#1c1917")}
                          </>
                        );
                      })()
                    )}
                    {topRank && (
                      // Auto-width chip centered over the bar, floating in the
                      // reserved headroom just above the bar's top — no full-
                      // width background to poke past the bar as a ghost bar.
                      <span
                        className="absolute left-1/2 -translate-x-1/2 text-[7px] font-bold text-stone-900 tabular-nums leading-none whitespace-nowrap"
                        style={{ top: `max(0px, calc(${topPct}% - 9px))` }}
                      >
                        #{topRank}
                      </span>
                    )}
                    {navigable && (
                      // Full-column tap target laid over the bar (a sibling of
                      // the popup, not its parent — the popup carries its own
                      // button and buttons can't nest).
                      <button
                        type="button"
                        onClick={() => seasonGo.arm(x.season)}
                        aria-label={`${self.name} ${x.season}, ${metricLabel}${shareMode ? "" : " value added"} ${fmtM(x.m)} — tap to confirm opening it`}
                        aria-expanded={isArmed}
                        className={`absolute inset-0 rounded-sm cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-stone-500 ${isArmed ? "bg-stone-900/10" : "hover:bg-stone-900/5"}`}
                      />
                    )}
                    {isArmed && (
                      // The gate: the armed bar raises this popup, and only its
                      // "Go →" navigates. Anything else disarms (useGatedGo
                      // swallows that tap, so it can't also open a row).
                      // It hangs BELOW the bar (over the year labels, which it
                      // restates) rather than above it — there's only the
                      // header gap up there, and covering the section title
                      // reads worse than covering three axis ticks.
                      <ClampedPopup boundsRef={trendRowRef} className="top-full mt-1 z-20">
                        <span
                          ref={seasonGo.goRef}
                          className="inline-flex items-stretch gap-0.5 whitespace-nowrap rounded-sm px-[1px] py-[1px] shadow-sm"
                          // GOLD_BG is translucent: lay it over white so the axis labels
                          // and hint underneath don't bleed through the text.
                          style={{ background: `linear-gradient(${GOLD_BG}, ${GOLD_BG}), #fff`, border: `1px solid ${withAlpha(GOLD, 0.7)}` }}
                        >
                          {stepBtn(prevX, -1)}
                          <span className="flex flex-col items-center justify-center">
                            <span className="inline-flex items-center gap-1">
                              <span className="text-[9px] font-semibold tabular-nums text-stone-900">{x.season}</span>
                              {x.team && (
                                <span className="text-[8px] font-bold uppercase tracking-wider" style={{ color: teamInk(x.team) }}>{x.team}</span>
                              )}
                              <span className={`text-[9px] font-bold tabular-nums ${x.m < 0 ? "text-red-700" : "text-stone-900"}`}>{fmtM(x.m)}</span>
                              <button
                                type="button"
                                onClick={() => seasonGo.confirm(() => goToSeason(x))}
                                className="text-[8px] font-semibold leading-none inline-flex items-center gap-0.5 rounded-sm bg-stone-900 text-white px-1 py-[2px] hover:brightness-125 touch-manipulation"
                                title={`Open ${self.name} ${x.season}`}
                              >
                                Go <span aria-hidden>→</span>
                              </button>
                            </span>
                            {rateLine != null && rateLine !== "" && (
                              <span className="text-[8px] font-medium tabular-nums text-stone-700 leading-none mt-[1px]">{rateLine}</span>
                            )}
                          </span>
                          {stepBtn(nextX, 1)}
                        </span>
                      </ClampedPopup>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-start gap-[2px] px-1 mt-0.5">
              {d.mine.map((x, i) => (
                <span
                  key={x.season}
                  style={{ maxWidth: "10%" }}
                  className={`flex-1 min-w-0 text-center text-[7px] tabular-nums leading-tight ${i === curIdx ? "text-stone-900 font-bold" : "text-stone-400"}`}
                >
                  {yearTag(x.season)}
                </span>
              ))}
            </div>
            {canGoSeason && (
              <div className="text-[8px] italic text-stone-400 mt-1 px-1">Tap a season (‹ › to step), then <span className="font-semibold not-italic">Go →</span>, to open that {focused ? `${shortName(self.name)} ` : ""}season.</div>
            )}
          </>
        )}
      </div>}
    </div>
  );
}
