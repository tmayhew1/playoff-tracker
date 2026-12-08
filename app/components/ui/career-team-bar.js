"use client";

import { useEffect, useRef, useState } from "react";
import { barColor, barInk, placeLabels } from "../../lib/team-segments";


// Three letters at 9px bold with wide tracking, plus a hair of slack. Fixed
// rather than measured: every code is three characters, and a fixed width keeps
// the layout from jumping while fonts load.
const LABEL_W = 24;


// A career's VA as one bar split into the franchises that earned it, earliest
// first (the same split as Legacy's bars), with each team's code under its
// segment. Labels are placed by placeLabels so they never overlap at phone
// width: a sliver of a stint still gets its code, nudged beside its neighbour,
// in the segment's own color so it can be read back to it.
export function CareerTeamBar({ segments, className = "" }) {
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

  const labels = placeLabels(segments, width, LABEL_W);
  return (
    <div ref={ref} className={className}>
      <div className="h-1.5 bg-stone-100 rounded-sm overflow-hidden flex gap-px">
        {segments.map((t) => (
          <div
            key={t.team}
            className="h-full"
            style={{ width: `${t.share * 100}%`, backgroundColor: barColor(t.team) }}
            title={`${t.team} · ${t.seasons} season${t.seasons === 1 ? "" : "s"} · ${(t.share * 100).toFixed(0)}% of the bar`}
          />
        ))}
      </div>
      <div className="relative h-3.5 mt-0.5" aria-label={segments.map((t) => t.team).join(", ")}>
        {labels.map((l) => (
          <span
            key={l.team}
            className="absolute top-0 text-[9px] font-bold tracking-wider leading-none text-center"
            style={{ left: l.x - LABEL_W / 2, width: LABEL_W, color: barInk(l.team) }}
            aria-hidden
          >{l.team}</span>
        ))}
      </div>
    </div>
  );
}
