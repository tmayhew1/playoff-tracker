"use client";

import { useEffect, useRef } from "react";
import { VOLUME_CREDIT } from "../scoring";
import { GOLD, MIDNIGHT_PURPLE } from "../lib/format";
import { useVAMode } from "../lib/va-mode";
import { VAExplainer } from "./va-explainer";


// Advanced settings: the one home for the switches that change how VA is
// priced — VA+ (add defense) and USG-ADJ (the usage-adjusted scoring baseline).
// Both used to sit as chips in each board's header and as a page-level
// LG AVG / USG-Adjusted row; they now live behind a sliders icon in the board
// headers, and open in a full-screen panel that explains each one.
//
// State lives in lib/va-mode.js (one provider for the page), so the panel and
// every board read the same values and can never disagree.


// Sliders glyph: three horizontal tracks, each with a knob.
function SlidersIcon({ className = "w-4 h-4" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden="true">
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
      <circle cx="9" cy="6" r="2.2" fill="white" />
      <circle cx="15" cy="12" r="2.2" fill="white" />
      <circle cx="7" cy="18" r="2.2" fill="white" />
    </svg>
  );
}

// VA+ in the defensive strip's palette, as the old chip wore it.
function VaPlusLabel() {
  return (
    <span
      style={{
        backgroundImage: `linear-gradient(100deg, ${GOLD} 20%, #dc2626 90%)`,
        WebkitBackgroundClip: "text",
        backgroundClip: "text",
        color: "transparent",
        WebkitTextFillColor: "transparent",
      }}
    >VA+</span>
  );
}


// The board-header button. With nothing changed it's just the icon; with a
// setting on, the setting's short name rides beside it, so a board priced
// differently from the default still says so at a glance (the pinned header
// is often all that's on screen).
export function AdvancedSettingsButton({ className = "" }) {
  const { usgAdj, metric, setSettingsOpen } = useVAMode();
  const plus = metric === "vaPlus";
  const active = usgAdj || plus;
  return (
    <button
      type="button"
      onClick={() => setSettingsOpen(true)}
      aria-label={`Advanced settings${active ? ` (on: ${[plus && "VA+", usgAdj && "USG-ADJ"].filter(Boolean).join(", ")})` : ""}`}
      title="Advanced settings"
      className={`normal-case tracking-normal text-[10px] font-semibold inline-flex items-center gap-1 px-1.5 py-0.5 border rounded-sm whitespace-nowrap ${
        active ? "bg-stone-50 text-stone-800 border-stone-400" : "bg-white text-stone-500 border-stone-300 hover:bg-stone-50"
      } ${className}`}
    >
      <SlidersIcon className="w-3.5 h-3.5" />
      {plus && <VaPlusLabel />}
      {usgAdj && <span>USG-ADJ</span>}
    </button>
  );
}


function Switch({ on, onChange, label, color = "#1c1917" }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
      style={{ backgroundColor: on ? color : "#d6d3d1" }}
    >
      <span
        className="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform"
        style={{ transform: on ? "translateX(22px)" : "translateX(2px)" }}
      />
    </button>
  );
}

function SettingRow({ title, tag, on, onChange, color, children }) {
  return (
    <div className="p-3 bg-white border border-stone-300">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="subhead">{title}</div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-stone-500 mt-0.5">{tag}</div>
        </div>
        <Switch on={on} onChange={onChange} label={title} color={color} />
      </div>
      <div className="mt-2 text-sm text-stone-700 leading-relaxed space-y-1.5">{children}</div>
    </div>
  );
}

// "half", or the credit as a multiple if it's ever set to something else.
const volumeWord = VOLUME_CREDIT === 0.5 ? "half" : `${VOLUME_CREDIT}×`;

export function AdvancedSettingsPanel() {
  const { usgAdj, setUsgAdj, metric, setMetric, settingsOpen, setSettingsOpen } = useVAMode();
  const closeRef = useRef(null);

  // Escape closes; the page under the panel doesn't scroll while it's open;
  // focus moves into the panel so keyboard and screen-reader users land in it.
  useEffect(() => {
    if (!settingsOpen) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setSettingsOpen(false); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;
  const close = () => setSettingsOpen(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="advanced-settings-title"
      className="fixed inset-0 z-50 bg-stone-100 overflow-y-auto overscroll-contain"
    >
      <div className="sticky top-0 z-10 bg-stone-100/95 backdrop-blur border-b-2 border-stone-900">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <h2 id="advanced-settings-title" className="headline flex items-center gap-2 text-stone-900">
            <SlidersIcon className="w-4 h-4" />
            Advanced settings
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] bg-stone-900 text-white"
          >Done</button>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 py-4 space-y-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* How VA is built, before the switches that change it. */}
        <VAExplainer />

        <div>
          <h3 className="subhead mb-1">Settings</h3>
          <p className="text-xs text-stone-500 leading-relaxed mb-3">
            Both apply across the app: the leaderboards, player careers, breakdowns, box scores and comparisons.
          </p>
          <div className="space-y-3">
            <SettingRow
              title="Add defense"
              tag={<>Shows as <VaPlusLabel /></>}
              on={metric === "vaPlus"}
              onChange={(v) => setMetric(v ? "vaPlus" : "va")}
              color={MIDNIGHT_PURPLE}
            >
              <p>
                Steals and blocks miss most of defense. VA+ adds a defensive value to each season: how his team&apos;s
                defense did with him on the floor compared with the rest of the team, plus a share of how the
                team&apos;s defense compared with the league.
              </p>
              <p className="text-stone-500">
                <span className="font-semibold text-stone-700">What changes:</span> the boards sort by VA+, the columns
                read VA+ and VA+/G, and each row shows its defense bar (gold adds points, red takes them away).
              </p>
            </SettingRow>

            <SettingRow
              title="Usage-adjusted scoring"
              tag="Shows as USG-ADJ"
              on={usgAdj}
              onChange={setUsgAdj}
            >
              <p>
                By default, scoring volume is paid in full: every point above what the league scores in his minutes
                counts, because someone has to score the points.
              </p>
              <p>
                Usage-adjusted scoring splits that in two. Points above the going rate on the shots and free throws
                he took are still paid in full. The extra scoring load he carried is paid at {volumeWord} value.
                Efficiency counts the same, and volume still counts, just not at full value.
              </p>
              <p className="text-stone-500">
                <span className="font-semibold text-stone-700">What changes:</span> every VA is recalculated.
                High-usage scorers usually drop and efficient low-usage players rise. Legacy and College don&apos;t
                change, because they always use the standard scoring line.
              </p>
            </SettingRow>
          </div>
        </div>

        <button
          type="button"
          onClick={close}
          className="w-full py-3 text-xs font-bold uppercase tracking-[0.2em] bg-stone-900 text-white"
        >Done</button>
      </div>
    </div>
  );
}
