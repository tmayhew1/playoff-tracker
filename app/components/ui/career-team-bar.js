"use client";

import { useEffect, useRef, useState } from "react";
import { barColor, barInk, barStrength, placeAllLabels } from "../../lib/team-segments";


// Three letters at 9px bold with wide tracking, plus a hair of slack. Fixed
// rather than measured: every code is three characters, and a fixed width keeps
// the layout from jumping while fonts load.
const LABEL_W = 24;
// The strip between the bar and the codes that the leader lines cross.
const LEAD_H = 9;


// A career as one bar split into the franchises it was played for, earliest
// first, with every team's code in a row under it, in the team's own color. A
// straight line in the team's color runs from the center of its segment to its
// code. Where there's room the code sits straight under its segment and the
// line is a short tick; where thin segments crowd, the codes are spread apart
// (placeAllLabels) and the lines fan out to them, in order, so none cross.
//
// A segment with `vaPerG` is colored as strongly as that value added per game
// (barStrength); without it, at full strength.
//
// With `onPick`, each segment and each code is a button: it calls onPick with
// its team. With `active` set, every other team's segment, line and code are
// dimmed, so the bar itself shows which team the page is filtered to.
const DIM = 0.25;
export function CareerTeamBar({ segments, active = null, onPick = null, className = "" }) {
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
  return (
    <div ref={ref} className={`relative ${className}`}>
      <div className="h-1.5 bg-stone-100 rounded-sm overflow-hidden flex gap-px">
        {segments.map((t) => (
          <div
            key={t.team}
            className="h-full"
            style={{
              width: `${t.share * 100}%`, backgroundColor: barColor(t.team),
              opacity: dim(t.team) * (t.vaPerG == null ? 1 : barStrength(t.vaPerG)), transition: "opacity 120ms",
            }}
            title={`${t.team} · ${t.seasons} season${t.seasons === 1 ? "" : "s"}${t.vaPerG == null ? "" : ` · ${t.vaPerG.toFixed(2)} value added per game`}`}
          />
        ))}
      </div>
      <svg width={width || 0} height={LEAD_H} className="block" aria-hidden>
        {labels.map((l) => (
          <line
            key={l.team}
            x1={l.anchor} y1={0} x2={l.x} y2={LEAD_H}
            stroke={barColor(l.team)}
            strokeWidth={1}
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
