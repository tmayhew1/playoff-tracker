"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { scrollBehavior } from "../../lib/motion";

// One line of buttons that scrolls sideways: NBA Today's days and a Look Ahead
// player's seasons. `items` are { key, label, title? }, `at` the picked one's
// index (-1 for none) and onPick(i) hears a tap. `tabs` is for a strip that
// always has one picked (a tablist); otherwise each is a button that toggles.
// `fade` names the gradient behind the back arrow, matching the page under it.
export function StripTabs({ items, at, onPick, label, tabs = false, fade = "from-stone-100 via-stone-100/95", className = "" }) {
  // Center the picked tab in the strip (as near as its ends allow), without
  // moving the page, so the next one over is always there to tap. The strip
  // is `relative`, so a tab's offsetLeft is measured from its start.
  const strip = useRef(null);
  useEffect(() => {
    const el = strip.current, tab = el?.children[at];
    if (!el || !tab) return;
    el.scrollTo({ left: tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2, behavior: scrollBehavior() });
  }, [at]);
  // While the picked tab sits centered with others scrolled off to its left, a
  // light arrow at the strip's left end goes back to the first. Scrolling
  // the strip by hand off that center puts the arrow away.
  const [centered, setCentered] = useState(false);
  const checkCentered = useCallback(() => {
    const el = strip.current, tab = el?.children[at];
    if (!el || !tab) return setCentered(false);
    const off = tab.offsetLeft + tab.offsetWidth / 2 - (el.scrollLeft + el.clientWidth / 2);
    setCentered(at > 0 && el.scrollLeft > 1 && Math.abs(off) < 4);
  }, [at]);
  useEffect(() => { checkCentered(); }, [checkCentered]);
  return (
    <div className={`relative ${className}`}>
      <div ref={strip} role={tabs ? "tablist" : "group"} aria-label={label} onScroll={checkCentered}
        className="relative flex gap-1.5 overflow-x-auto no-scrollbar">
        {items.map((x, i) => (
          <button key={x.key} type="button" title={x.title} onClick={() => onPick(i)}
            {...(tabs ? { role: "tab", "aria-selected": i === at } : { "aria-pressed": i === at })}
            className={`shrink-0 w-[5.75rem] py-1.5 text-[10px] uppercase tracking-wider tabular-nums whitespace-nowrap border ${i === at
              ? "bg-white border-stone-900 text-stone-900 font-bold"
              : "bg-white border-stone-300 text-stone-600 hover:bg-stone-50"}`}>
            {x.label}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => onPick(0)} aria-label={`Back to ${items[0]?.label}`} tabIndex={centered ? 0 : -1}
        className={`absolute inset-y-0 left-0 w-12 flex items-center pl-1 text-stone-500 bg-gradient-to-r ${fade} to-transparent transition-opacity duration-200 ${centered ? "opacity-100" : "opacity-0 pointer-events-none"}`}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 3 5 8l5 5" />
        </svg>
      </button>
    </div>
  );
}
