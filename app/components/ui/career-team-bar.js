"use client";

import { useEffect, useRef, useState } from "react";
import { barColor, barInk, placeAllLabels } from "../../lib/team-segments";


// Three letters at 9px bold with wide tracking, plus a hair of slack. Fixed
// rather than measured: every code is three characters, and a fixed width keeps
// the layout from jumping while fonts load.
const LABEL_W = 24;
// The strip between the bar and the codes that the leader lines cross.
const LEAD_H = 12;


// A career's VA as one bar split into the franchises that earned it, earliest
// first (the same split as Legacy's bars), with every team's code in a row
// under it, in the team's own color. A code sits straight under its segment
// where there's room; where a sliver's code would collide with a neighbour's,
// the codes are spread apart (placeAllLabels) and a thin leader line in the
// team's color runs from the segment down to its code, so every team appears.
//
// `leaders` picks how the lines are drawn: "fan" runs a straight line from
// segment to code; "elbow" drops, jogs sideways and drops again, like a
// family tree.
//
// With `onPick`, each segment and each code is a button: it calls onPick with
// its team. With `active` set, every other team's segment, line and code are
// dimmed, so the bar itself shows which team the page is filtered to.
const DIM = 0.25;
export function CareerTeamBar({ segments, active = null, onPick = null, leaders = "fan", className = "" }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setWidth(el.getBoundingClientRect().width);
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const labels = placeAllLabels(segments, width, LABEL_W);
  const dim = (t) => (active && t !== active ? DIM : 1);
  // Elbow runs are stacked so none crosses another's drop: among codes pushed
  // left, the further right a code sits the lower its run; pushed right, the
  // other way round.
  const runY = new Map();
  if (leaders === "elbow") {
    const lefts = labels.filter((l) => l.x < l.anchor - 0.5);
    const rights = labels.filter((l) => l.x > l.anchor + 0.5).reverse();
    const levels = Math.max(lefts.length, rights.length, 1);
    const y = (i) => 2 + (i * (LEAD_H - 4)) / Math.max(1, levels - 1);
    lefts.forEach((l, i) => runY.set(l.team, levels === 1 ? LEAD_H / 2 : y(i)));
    rights.forEach((l, i) => runY.set(l.team, levels === 1 ? LEAD_H / 2 : y(i)));
  }
  const path = (l) => {
    const a = l.anchor, x = l.x;
    if (leaders === "elbow") {
      const mid = runY.get(l.team) ?? LEAD_H / 2;
      return `M${a},0 V${mid} H${x} V${LEAD_H}`;
    }
    return `M${a},0 L${x},${LEAD_H}`;
  };
  return (
    <div ref={ref} className={`relative ${className}`}>
      <div className="h-1.5 bg-stone-100 rounded-sm overflow-hidden flex gap-px">
        {segments.map((t) => (
          <div
            key={t.team}
            className="h-full"
            style={{
              width: `${t.share * 100}%`, backgroundColor: barColor(t.team),
              opacity: dim(t.team), transition: "opacity 120ms",
            }}
            title={`${t.team} · ${t.seasons} season${t.seasons === 1 ? "" : "s"} · ${(t.share * 100).toFixed(0)}% of the bar`}
          />
        ))}
      </div>
      <svg width={width || 0} height={LEAD_H} className="block" aria-hidden>
        {labels.map((l) => (
          <path
            key={l.team}
            d={path(l)}
            fill="none"
            stroke={barColor(l.team)}
            strokeWidth={1}
            shapeRendering={leaders === "elbow" ? "crispEdges" : "geometricPrecision"}
            style={{ opacity: dim(l.team), transition: "opacity 120ms" }}
          />
        ))}
      </svg>
      <div className="relative h-3.5" aria-label={segments.map((t) => t.team).join(", ")}>
        {labels.map((l) => {
          const style = {
            left: l.x - LABEL_W / 2, width: LABEL_W, color: barInk(l.team),
            opacity: dim(l.team), transition: "opacity 120ms",
          };
          const cls = "absolute top-0 text-[9px] font-bold tracking-wider leading-none text-center";
          if (!onPick) return <span key={l.team} className={cls} style={style} aria-hidden>{l.team}</span>;
          return (
            <button
              key={l.team}
              type="button"
              onClick={() => onPick(l.team)}
              className={`${cls} cursor-pointer h-3.5`}
              style={style}
              aria-pressed={active === l.team}
              aria-label={active === l.team ? `Show every team, not just ${l.team}` : `Show only ${l.team} seasons`}
            >{l.team}</button>
          );
        })}
      </div>
      {onPick && (
        <div className="absolute inset-x-0 top-0 flex gap-px" style={{ height: 6 + LEAD_H }}>
          {segments.map((t) => (
            <button
              key={t.team}
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={() => onPick(t.team)}
              className="h-full cursor-pointer"
              style={{ width: `${t.share * 100}%` }}
              title={active === t.team ? `Tap to show every team again` : `Tap to show only ${t.team} seasons`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
