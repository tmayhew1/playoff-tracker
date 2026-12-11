"use client";

import { useState } from "react";
import { fmtNum, lighten, withAlpha } from "../lib/format";
import { rollingAverage, rollingWindowsFor } from "../lib/rolling";


export function GameVAChart({ values, color = "#57534e", selected, onSelect, partitions, seriesRange, label = "VA by Game", avgOther = null, avgSelected = null, overlayValues = null, overlayColor = "#57534e", overlayFill = null, monthMarks = null }) {
  const stroke = color;
  // Always show at least 4 game slots; pad with nulls so G1..G4 render even
  // for 1- or 2-game series. The comparison overlay (if any) can be longer
  // than the primary run — the x-domain covers both, aligned at game 1.
  const n = Math.max(values.length, overlayValues?.length || 0, 4);
  const padded = values.length >= n ? values : [...values, ...Array(n - values.length).fill(null)];
  const overlay = overlayValues
    ? (overlayValues.length >= n ? overlayValues : [...overlayValues, ...Array(n - overlayValues.length).fill(null)])
    : null;
  // Trend line (ported from the Shiny app's rolling average): a trailing
  // average over the last few games, offered once the line is long enough to
  // show a trend. With it on, the games stay on the chart as pale dots under
  // the averaged line, and the compared run is averaged the same way. Taps,
  // the selection and the average reference lines still read single games.
  const windows = rollingWindowsFor(values);
  const [rollPick, setRollPick] = useState(1);
  const roll = windows.includes(rollPick) ? rollPick : 1;
  const line = roll > 1 ? rollingAverage(padded, roll) : padded;
  const overlayLine = overlay && roll > 1 ? rollingAverage(overlay, roll) : overlay;
  const W = 320, H = 100;
  const pad = { l: 14, r: 10, t: 22, b: 8 };
  // Only the top point of the drawn line gets a value label (max anchor for
  // scale): the top game, or the top stretch of the trend line.
  let topIdx = -1, topVal = -Infinity;
  line.forEach((v, i) => { if (v != null && v > topVal) { topVal = v; topIdx = i; } });
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  // Extra strip below the plotting area where the avg-delta label parks,
  // directly beneath the shaded band so it never overlaps the data.
  const STRIP = 13;
  const nums = [...padded, ...(overlay || [])].filter((v) => v != null);
  let vMin = Math.min(0, ...(nums.length ? nums : [0]));
  let vMax = Math.max(0, ...(nums.length ? nums : [0]));
  if (vMin === vMax) { vMin -= 1; vMax += 1; }
  const x = (i) => pad.l + (i / (n - 1)) * innerW;
  const y = (v) => pad.t + (1 - (v - vMin) / (vMax - vMin)) * innerH;
  // color (the player's accent) is already set above as `stroke`.

  // A path through a series' points. The trend line bridges a game sat out
  // (the average carries across it); the game-by-game line breaks there.
  const pathOf = (pts) => {
    let out = "", open = false;
    for (let i = 0; i < n; i++) {
      if (pts[i] == null) { if (roll === 1) open = false; continue; }
      out += `${open ? "L" : "M"} ${x(i)} ${y(pts[i])} `;
      open = true;
    }
    return out;
  };
  const d = pathOf(line);
  const dOverlay = overlayLine ? pathOf(overlayLine) : "";

  return (
    <div className="mt-2 mb-3">
      <div className="text-[9px] uppercase tracking-widest text-stone-500 mb-1 text-center">{label}</div>
      <div className="relative">
      <svg viewBox={`0 0 ${W} ${H + STRIP}`} className="w-full block">
        {/* Series-band shading (used when a series is selected but no
            single game has been drilled into) */}
        {selected == null && Array.isArray(seriesRange) && (() => {
          const colW = innerW / (n - 1);
          const [a, b] = seriesRange;
          return (
            <rect
              x={x(a) - colW / 2}
              y={0}
              width={x(b) - x(a) + colW}
              height={H}
              fill={withAlpha(stroke, 0.10)}
              stroke={withAlpha(stroke, 0.30)}
              strokeWidth="1"
            />
          );
        })()}
        {/* Selected column shading sits behind everything else */}
        {selected != null && padded[selected - 1] != null && (() => {
          // At least a finger's width: a long run's columns are a few units
          // wide, and the shade would read as a sliver.
          const colW = Math.max(innerW / (n - 1), 26);
          return (
            <rect
              x={x(selected - 1) - colW / 2}
              y={0}
              width={colW}
              height={H}
              fill={withAlpha(stroke, 0.12)}
              stroke={withAlpha(stroke, 0.35)}
              strokeWidth="1"
            />
          );
        })()}
        {/* Zero axis: SOLID and marked with a "0" in the left gutter, so
            it's plainly the baseline and never blurs into the dashed/
            dotted gray average reference lines. */}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#78716c" strokeWidth="1" />
        <text x={pad.l - 3} y={y(0)} fontSize="7" textAnchor="end" dominantBaseline="middle" fill="#6f6863" className="tabular-nums">0</text>
        {/* Reference: dim full-width line at the average of the "other"
            games (other series in series view, other games in game view). */}
        {avgOther != null && (
          <line
            x1={pad.l}
            x2={W - pad.r}
            y1={y(avgOther)}
            y2={y(avgOther)}
            stroke="#a8a29e"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}
        {/* Reference: solid line at the average of the selected series,
            drawn only inside the series band (game-view doesn't get the
            line — its selected column already shows the value). */}
        {avgSelected != null && Array.isArray(seriesRange) && (() => {
          const colW = innerW / (n - 1);
          const [a, b] = seriesRange;
          return (
            <line
              x1={x(a) - colW / 2}
              x2={x(b) + colW / 2}
              y1={y(avgSelected)}
              y2={y(avgSelected)}
              stroke={stroke}
              strokeWidth="1.5"
              opacity="0.85"
            />
          );
        })()}
        {/* Series partitions: dotted vertical between i-1 and i */}
        {(partitions || []).map((j) => {
          if (j <= 0 || j >= n) return null;
          const px = (x(j - 1) + x(j)) / 2;
          return (
            <line
              key={`part-${j}`}
              x1={px} x2={px}
              y1={pad.t - 6}
              y2={H - pad.b + 4}
              stroke="#a8a29e"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          );
        })}
        {/* Month boundaries (a recent-games line, lib/month-tables.js
            monthMarks): a faint dotted divider before each game that opens
            a month, and the month's name small in the strip below, the
            line's first month at its left edge. The names step aside while
            the strip holds the avg-delta label. */}
        {(monthMarks || []).map((m) => {
          if (m.at < 0 || m.at >= n) return null;
          const px = m.start ? x(m.at) : (x(m.at - 1) + x(m.at)) / 2;
          const showName = !(avgSelected != null && avgOther != null && avgSelected !== avgOther);
          return (
            <g key={`month-${m.at}`} pointerEvents="none">
              {!m.start && <line x1={px} x2={px} y1={pad.t - 4} y2={H + 2} stroke="#d6d3d1" strokeWidth="0.75" strokeDasharray="1.5 2" />}
              {showName && (
                <text x={m.start ? px - 2 : px + 2} y={H + 9} fontSize="7" textAnchor="start" fill="#a8a29e">{m.label}</text>
              )}
            </g>
          );
        })}
        {/* Comparison overlay run: dashed line in the compared player's color
            with dots that are pale inside and ringed in it — the same
            light-inside/outlined-in-the-color shape his bars wear in the
            compare panel — under the main line. */}
        {overlay && (
          <>
            <path d={dOverlay} fill="none" stroke={overlayColor} strokeWidth="1.5" strokeDasharray="5 3" strokeLinecap="round" strokeLinejoin="round" opacity="0.9" />
            {roll === 1 && overlay.map((v, i) => v == null ? null : (
              <circle key={`odot-${i}`} cx={x(i)} cy={y(v)} r="2.6" fill={withAlpha(overlayFill || lighten(overlayColor, 0.3), 0.5)} stroke={overlayColor} strokeWidth="1.2" />
            ))}
          </>
        )}
        {/* Under the trend line, each game as a pale dot (the picked one
            still full size and ringed, so a tap shows what it picked). */}
        {roll > 1 && padded.map((v, i) => v == null ? null : (
          <circle key={`gdot-${i}`} cx={x(i)} cy={y(v)} r={selected === i + 1 ? 4 : 2.4} fill={withAlpha(stroke, selected === i + 1 ? 0.7 : 0.28)} stroke={selected === i + 1 ? "#1c1917" : "none"} strokeWidth="1" />
        ))}
        <path d={d} fill="none" stroke={stroke} strokeWidth={roll > 1 ? 2.25 : 1.75} strokeLinecap="round" strokeLinejoin="round" />
        {line.map((v, i) => v == null ? null : (
          <g key={`dot-${i}`}>
            {roll === 1 && <circle cx={x(i)} cy={y(v)} r={selected === i + 1 ? 5 : 3.5} fill={stroke} stroke={selected === i + 1 ? "#1c1917" : "none"} strokeWidth="1" />}
            {i === topIdx && (
              <text x={x(i)} y={y(v) - 9} fontSize="9" textAnchor="middle" fill={v < 0 ? "#d1141b" : "#44403c"} className="tabular-nums">{fmtNum(v, 1)}</text>
            )}
          </g>
        ))}
        {/* Avg delta, parked in the strip directly beneath the shaded
            band/column so it never collides with the data. The band ties
            it to the selection horizontally; the two avg reference lines
            still carry the gap visually. Centered under the band and
            clamped to stay on-chart. */}
        {avgSelected != null && avgOther != null && avgSelected !== avgOther && (() => {
          let center;
          if (Array.isArray(seriesRange)) {
            center = (x(seriesRange[0]) + x(seriesRange[1])) / 2;
          } else if (selected != null) {
            center = x(selected - 1);
          } else {
            return null;
          }
          const up = avgSelected > avgOther;
          const rounded = Math.round((avgSelected - avgOther) * 10) / 10;
          const signStr = rounded > 0 ? "+" : "";
          const labelX = Math.max(30, Math.min(W - 30, center));
          return (
            <text x={labelX} y={H + 9} fontSize="9" textAnchor="middle" pointerEvents="none" className="tabular-nums">
              <tspan fill={stroke} fontWeight="600">{`${up ? "▲" : "▼"} ${signStr}${fmtNum(rounded, 1)}`}</tspan>
              <tspan fill="#6f6863" dx="2" fontStyle="italic">{up ? "better" : "worse"}</tspan>
            </text>
          );
        })()}
        {/* Full-height column hit zones, layered last so they capture taps */}
        {padded.map((v, i) => {
          const hasData = v != null;
          if (!hasData || !onSelect) return null;
          const isSel = selected === i + 1;
          const colW = innerW / (n - 1);
          return (
            <rect
              key={`hit-${i}`}
              x={x(i) - colW / 2}
              y={0}
              width={colW}
              height={H}
              fill="transparent"
              className="cursor-pointer"
              onClick={() => onSelect(isSel ? null : i + 1)}
            />
          );
        })}
      </svg>
      </div>
      {windows.length > 0 && (() => {
        // One plain-text label that names what the line shows; a tap steps
        // to the next option (each game, then each average, then back).
        const opts = [1, ...windows];
        const next = opts[(opts.indexOf(roll) + 1) % opts.length];
        const name = (w) => (w === 1 ? "Each game" : `${w}-game average`);
        return (
          <div className="flex justify-center mt-1">
            <button
              type="button"
              onClick={() => setRollPick(next)}
              aria-label={`Line shows: ${name(roll)}. Tap for ${name(next).toLowerCase()}`}
              className="select-none text-[9px] uppercase tracking-widest font-semibold text-stone-600 hover:text-stone-900"
            >
              {name(roll)}
            </button>
          </div>
        );
      })()}
    </div>
  );
}


// A player's Value Added per game in each month of a season, one bar per
// month, the month being read drawn in full color and the rest pale: it sets
// the open month against the rest of the season. `months` is
// [{ key, label, year, vapg, gp, current, home }], with vapg null for a month
// sat out. `year` labels the first month and each new year under the month
// names. With `onSelect`, every other month that has a value is tappable
// (onSelect(i)), and `home` outlines the month the chart was opened from while
// another is being read. `share` (0 to 1) darkens that part of a bar, from
// its right edge: how much of the month a recent-games window covers.
export function MonthlyVAChart({ months, color = "#57534e", label = "VA / Game by Month", note = null, onSelect = null }) {
  const vals = months.map((m) => m.vapg).filter((v) => v != null);
  const years = months.map((m, i) => (m.year && (i === 0 || months[i - 1].year !== m.year) ? m.year : null));
  const hasYears = years.some(Boolean);
  const W = 320, H = hasYears ? 102 : 92;
  // A negative month's value sits under its bar, so leave room above the
  // month names for it.
  const pad = { l: 14, r: 6, t: 14, b: (vals.some((v) => v < 0) ? 26 : 16) + (hasYears ? 10 : 0) };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  let vMin = Math.min(0, ...vals), vMax = Math.max(0, ...vals);
  if (vMin === vMax) { vMin -= 1; vMax += 1; }
  const y = (v) => pad.t + (1 - (v - vMin) / (vMax - vMin)) * innerH;
  const slot = innerW / Math.max(months.length, 1);
  const barW = Math.min(26, slot * 0.62);
  const nameY = H - 4 - (hasYears ? 10 : 0);
  // Many narrow bars (a season in runs of five): every other name, counted
  // from the newest, and smaller values over the bars.
  const thin = slot < 24;
  const valueSize = thin ? 6.5 : 8;
  const nameSize = slot < 36 ? 7 : 8;
  return (
    <div className="mt-1 mb-3">
      <div className="text-[9px] uppercase tracking-widest text-stone-500 mb-1 text-center">{label}</div>
      {note ? (
        <div className="py-4 text-[10px] text-stone-500 italic text-center">{note}</div>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full block" role="img" aria-label={label}>
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#78716c" strokeWidth="1" />
          <text x={pad.l - 3} y={y(0)} fontSize="7" textAnchor="end" dominantBaseline="middle" fill="#6f6863" className="tabular-nums">0</text>
          {months.map((m, i) => {
            const cx = pad.l + slot * (i + 0.5);
            const has = m.vapg != null;
            const neg = has && m.vapg < 0;
            const base = neg ? "#dc2626" : color;
            const top = has ? Math.min(y(m.vapg), y(0)) : y(0);
            const h = has ? Math.max(Math.abs(y(m.vapg) - y(0)), 1) : 0;
            const tappable = onSelect && has && !m.current;
            return (
              <g
                key={m.key || m.label}
                onClick={tappable ? () => onSelect(i) : undefined}
                style={tappable ? { cursor: "pointer" } : undefined}
                role={tappable ? "button" : undefined}
                aria-label={tappable ? `Show ${m.label}${m.year ? ` ${m.year}` : ""}` : undefined}
              >
                {tappable && <rect x={cx - slot / 2} y={0} width={slot} height={H} fill="transparent" />}
                {has && (
                  <rect
                    x={cx - barW / 2} y={top} width={barW} height={h}
                    fill={m.current ? base : withAlpha(base, 0.28)}
                    stroke={m.current ? "#1c1917" : m.home ? base : "none"} strokeWidth="1"
                    strokeDasharray={!m.current && m.home ? "2 1.5" : undefined}
                  />
                )}
                {/* The share of the month that falls in a recent-games window,
                    drawn dark from the bar's right edge (its latest games). */}
                {has && !m.current && m.share > 0 && (
                  <rect
                    x={cx + barW / 2 - barW * Math.min(m.share, 1)} y={top} width={barW * Math.min(m.share, 1)} height={h}
                    fill={base}
                  />
                )}
                {has && (
                  <text
                    x={cx} y={neg ? top + h + valueSize : top - 3} fontSize={valueSize} textAnchor="middle"
                    fill={m.current ? "#1c1917" : "#6f6863"} fontWeight={m.current ? 700 : 400} className="tabular-nums"
                  >{fmtNum(m.vapg, 1)}</text>
                )}
                {(!thin || m.current || (months.length - 1 - i) % 2 === 0) && <text
                  x={cx} y={nameY} fontSize={nameSize} textAnchor="middle"
                  fill={m.current ? "#1c1917" : has ? "#6f6863" : "#d6d3d1"} fontWeight={m.current ? 700 : 400}
                >{m.label}</text>}
                {years[i] && (
                  <text x={cx} y={H - 3} fontSize="6.5" textAnchor="middle" fill="#a8a29e" className="tabular-nums">{years[i]}</text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
