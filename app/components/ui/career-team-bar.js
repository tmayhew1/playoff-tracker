"use client";

import { useEffect, useRef, useState } from "react";
import { barColor, barInk, barStrength, placeTwoSided } from "../../lib/team-segments";
import { fmtNum } from "../../lib/format";


// Three letters at 9px bold with wide tracking, plus a hair of slack. Fixed
// rather than measured: every code is three characters, and a fixed width keeps
// the layout from jumping while fonts load.
const LABEL_W = 24;
// The strip between the bar and the codes that the leader lines cross.
const LEAD_H = 9;


// A career as one bar split into the stints it was played (a team, for as
// long as the player stayed), earliest first, with every team's code in the team's own color. A straight line in
// the team's color runs from the center of its segment to its code. When every
// code fits straight under its segment they all sit below; otherwise they
// alternate below and above the bar, spread apart on each side
// (placeTwoSided), and the lines fan out to them in order, so none cross.
//
// A segment with `vaPerG` is colored as strongly as that value added per game
// (barStrength); without it, at full strength.
//
// With `onPick`, each segment and each code is a button: it calls onPick with
// its team and its stint's key. With `active` set, every other team's segment,
// line and code are dimmed, so the bar itself shows which team the page is
// filtered to; stints whose keys are in `off` dim as well, so a team that came
// back twice can show just one of its runs.
const DIM = 0.25;
export function CareerTeamBar({ segments, active = null, off = [], onPick = null, className = "" }) {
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

  const { below, above } = placeTwoSided(segments, width, LABEL_W);
  const dim = (t, key) => (active && (t !== active || off.includes(key)) ? DIM : 1);
  const isOn = (t, key) => active === t && !off.includes(key);
  // Lines run from the bar's edge (y 0) to the codes' edge (y LEAD_H); the
  // strip above the bar is the same drawing flipped.
  const leaders = (row, up) => (
    <svg width={width || 0} height={LEAD_H} className="block" aria-hidden style={up ? { transform: "scaleY(-1)" } : undefined}>
      {row.map((l) => (
        <line
          key={l.key}
          x1={l.anchor} y1={0} x2={l.x} y2={LEAD_H}
          stroke={barColor(l.team)}
          strokeWidth={1}
          style={{ opacity: dim(l.team, l.key), transition: "opacity 120ms" }}
        />
      ))}
    </svg>
  );
  const codes = (row) => (
    <div className="relative h-3.5">
      {row.map((l) => {
        const style = {
          left: l.x - LABEL_W / 2, width: LABEL_W, color: barInk(l.team),
          opacity: dim(l.team, l.key), transition: "opacity 120ms",
        };
        const cls = `absolute ${row === above ? "bottom-0" : "top-0"} text-[9px] font-bold tracking-wider leading-none text-center`;
        if (!onPick) return <span key={l.key} className={cls} style={style} aria-hidden>{l.team}</span>;
        return (
          <button
            key={l.key}
            type="button"
            onClick={() => onPick(l.team, l.key)}
            className={`${cls} cursor-pointer h-3.5`}
            style={style}
            aria-pressed={isOn(l.team, l.key)}
            aria-label={isOn(l.team, l.key) ? `Drop this ${l.team} stint from the table` : `Show only ${l.team} seasons`}
          >{l.team}</button>
        );
      })}
    </div>
  );
  // The tap strip over the bar and its lines starts below the codes on top.
  const barTop = above.length ? 14 + LEAD_H : 0;
  return (
    <div ref={ref} className={`relative ${className}`} aria-label={segments.map((t) => t.team).join(", ")}>
      {above.length > 0 && (
        <>
          {codes(above)}
          {leaders(above, true)}
        </>
      )}
      <div className="h-1.5 bg-stone-100 rounded-sm overflow-hidden flex gap-px">
        {segments.map((t) => (
          <div
            key={t.key ?? t.team}
            className="h-full"
            style={{
              width: `${t.share * 100}%`, backgroundColor: barColor(t.team),
              opacity: dim(t.team, t.key ?? t.team) * (t.vaPerG == null ? 1 : barStrength(t.vaPerG)), transition: "opacity 120ms",
            }}
            title={`${t.team} · ${t.seasons} season${t.seasons === 1 ? "" : "s"}${t.vaPerG == null ? "" : ` · ${fmtNum(t.vaPerG, 2)} value added per game`}`}
          />
        ))}
      </div>
      {leaders(below, false)}
      {codes(below)}
      {onPick && (
        <div className="absolute inset-x-0 flex gap-px" style={{ top: barTop, height: 6 + LEAD_H }}>
          {segments.map((t) => (
            <button
              key={t.key ?? t.team}
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={() => onPick(t.team, t.key ?? t.team)}
              className="h-full cursor-pointer"
              style={{ width: `${t.share * 100}%` }}
              title={isOn(t.team, t.key ?? t.team) ? `Tap to drop this ${t.team} stint` : `Tap to show only ${t.team} seasons`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
