"use client";

import { useEffect, useRef } from "react";
import { LGA, USG_FTA_W, VOLUME_CREDIT } from "../scoring";
import { GOLD, MIDNIGHT_PURPLE } from "../lib/format";
import { useVAMode } from "../lib/va-mode";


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
          <div className="text-sm font-bold text-stone-900">{title}</div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-stone-400 mt-0.5">{tag}</div>
        </div>
        <Switch on={on} onChange={onChange} label={title} color={color} />
      </div>
      <div className="mt-2 text-xs text-stone-600 leading-relaxed space-y-1.5">{children}</div>
    </div>
  );
}

const SERIF = { fontFamily: "Georgia, 'Times New Roman', serif" };

// The ten categories, in plain words. Constants come from the current
// season's baselines so the panel can't drift from the scorer.
const fmt = (v, d = 2) => (v ?? 0).toFixed(d);
const GROUPS = [
  {
    title: "Scoring",
    items: [
      ["Scoring volume", `Points per minute above the league's typical ${fmt(LGA.laPTSperM, 3)}, times minutes.`],
      ["3-pointers", `3PT% above the league's ${fmt(LGA.la3P * 100, 1)}%, times attempts, at 3 points each.`],
      ["2-pointers", `2PT% above the league's ${fmt(LGA.la2P * 100, 1)}%, times attempts, at 2 points each.`],
      ["Free throws", `FT% above the league's ${fmt(LGA.laFT * 100, 1)}%, times attempts.`],
    ],
  },
  {
    title: "Playmaking & defense",
    items: [
      ["Assists", `Assists above the league rate, each worth the ${fmt(LGA.laFGPTSperMake * (1 - LGA.laFG))} points the pass added to the basket.`],
      ["Steals", `Steals above the league rate, each worth a possession (${fmt(LGA.laPTSperPoss)} pts).`],
      ["Blocks", "Blocks above the league rate, worth a possession when the defense secures the miss."],
      ["Turnovers", `Turnovers above the league rate, each costing a possession (${fmt(LGA.laPTSperPoss)} pts).`],
    ],
  },
  {
    title: "Rebounding",
    items: [
      ["Def. rebounds", "Boards above the league rate, worth the possession they end — more for a player who claims a big share of them."],
      ["Off. rebounds", "Boards above the league rate, worth the extra possession they create."],
    ],
  },
];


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
          <h2 id="advanced-settings-title" className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.3em] text-stone-900">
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
        <section className="p-3 bg-white border border-stone-300">
          <h3 className="text-[10px] font-bold uppercase tracking-[0.3em] text-stone-900 mb-2">How Value Added works</h3>
          <p className="text-xs text-stone-700 leading-relaxed mb-2">
            VA is the <span className="font-semibold">points a player creates above — or below — the typical NBA player</span> given
            the same workload. Every box-score skill is scored the same way:
          </p>
          <div className="p-2 mb-3 bg-stone-50 border border-stone-200 rounded text-center text-xs text-stone-700" style={SERIF}>
            ( player rate − <span className="text-amber-700 font-semibold">league rate</span> ) × opportunity × point value
          </div>
          {GROUPS.map((g) => (
            <div key={g.title} className="mb-2.5">
              <div className="text-[9px] uppercase tracking-widest text-stone-400 mb-1">{g.title}</div>
              {g.items.map(([label, desc]) => (
                <div key={label} className="py-1 border-b border-stone-100 last:border-b-0">
                  <div className="text-xs font-semibold text-stone-700">{label}</div>
                  <div className="text-[11px] text-stone-500 leading-snug">{desc}</div>
                </div>
              ))}
            </div>
          ))}
          <div className="p-2 bg-stone-900 text-white text-center text-xs font-semibold tracking-wide" style={SERIF}>
            VA = the sum of all ten
          </div>
          <p className="text-[10px] text-stone-500 leading-relaxed mt-2">
            League rates are each season&apos;s minutes-weighted medians, so a typical player scores 0 and a few
            high-usage stars can&apos;t drag the bar. Zero is average, not replacement — a negative VA means
            below-average production for the minutes played. The full formulas are on the Info tab.
          </p>
        </section>

        <div>
          <h3 className="text-[10px] font-bold uppercase tracking-[0.3em] text-stone-500 mb-2">Settings</h3>
          <p className="text-[11px] text-stone-500 leading-relaxed mb-3">
            Both apply across the app — the leaderboards, player careers, breakdowns, box scores and comparisons.
          </p>
          <div className="space-y-3">
            <SettingRow
              title="Add defense"
              tag={<><VaPlusLabel /> · VA + defensive value</>}
              on={metric === "vaPlus"}
              onChange={(v) => setMetric(v ? "vaPlus" : "va")}
              color={MIDNIGHT_PURPLE}
            >
              <p>
                Steals and blocks miss most of defense. VA+ adds each player-season&apos;s defensive value, built from a
                calibrated defensive rating: his edge over his own team&apos;s defense, plus a share of the team&apos;s edge over the league.
              </p>
              <p className="text-stone-500">
                <span className="font-semibold text-stone-700">What changes:</span> the boards re-sort by VA+, the columns
                read VA+ and VA+/G, and each row shows its defensive strip (gold adds, red subtracts).
              </p>
            </SettingRow>

            <SettingRow
              title="Usage-adjusted scoring"
              tag="USG-ADJ · scoring baseline"
              on={usgAdj}
              onChange={setUsgAdj}
            >
              <p>
                By default (<span className="font-semibold">LG AVG</span>), scoring volume pays a player in full for every
                point above the league&apos;s per-minute rate — absorbing a big load is rewarded at face value.
              </p>
              <p>
                USG-ADJ splits that line in two: points above the going rate on the possessions he used
                (FGA + {USG_FTA_W} × FTA), paid in full, and the extra load he carried, paid at {VOLUME_CREDIT}×.
                Efficiency counts the same; volume still counts, just not at face value.
              </p>
              <p className="text-stone-500">
                <span className="font-semibold text-stone-700">What changes:</span> every VA is re-priced. High-usage
                scorers usually drop, efficient low-usage players rise. Legacy and College don&apos;t change — they
                use the standard baseline.
              </p>
            </SettingRow>
          </div>
        </div>

        <button
          type="button"
          onClick={close}
          className="w-full py-3 text-[11px] font-bold uppercase tracking-[0.2em] bg-stone-900 text-white"
        >Done</button>
      </div>
    </div>
  );
}
