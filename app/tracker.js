"use client";

import { Component, useCallback, useEffect, useRef, useState } from "react";
import { HISTORY } from "./historical";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ExploreView } from "./components/explore";
import { AdvancedSettingsButton, AdvancedSettingsPanel } from "./components/advanced-settings";
import { VAModeProvider, useVAMode } from "./lib/va-mode";
import { shareQuery } from "./lib/share-params";
import { ShareProvider, useShareStore } from "./lib/share-state";
import { AwardNavProvider } from "./lib/award-nav";
import { PlayerNavProvider } from "./lib/player-nav";
import { GamesNavProvider } from "./lib/games-nav";
import { scrollBehavior } from "./lib/motion";

// Explore is the landing tab and ships in the page bundle. Every other tab's
// code loads the first time that tab is opened, so a visit that never leaves
// Explore doesn't download it.
const TabLoading = () => (
  <div className="py-10 text-center text-[11px] uppercase tracking-widest text-stone-400">Loading…</div>
);
const lazyView = (load) => dynamic(load, { loading: TabLoading });

// Catches a render error inside one tab (a data shape nobody expected, a lazy
// chunk that failed to download) so it costs that tab, not the page: the
// header and the tab strip stay up, and the reader can retry or go elsewhere.
// Keyed by tab where it is mounted, so switching tabs clears it.
class TabBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    console.error(error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="p-4 bg-white border border-stone-300 text-center">
        <p className="text-sm text-stone-700 mb-3">This tab hit an error and couldn’t be shown.</p>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="px-3 py-2 text-[11px] font-bold uppercase tracking-widest bg-stone-900 text-white"
        >Try again</button>
      </div>
    );
  }
}
const CollegeView = lazyView(() => import("./components/college-view").then((m) => m.CollegeView));
const DRatingView = lazyView(() => import("./components/drating-view").then((m) => m.DRatingView));
const HistoryView = lazyView(() => import("./components/history").then((m) => m.HistoryView));
const InfoView = lazyView(() => import("./components/info-view").then((m) => m.InfoView));
const LegacyView = lazyView(() => import("./components/legacy-view").then((m) => m.LegacyView));
const ShotZonesView = lazyView(() => import("./components/shot-zones-view").then((m) => m.ShotZonesView));
const UsageView = lazyView(() => import("./components/usage-view").then((m) => m.UsageView));
const DraftView = lazyView(() => import("./components/draft-view").then((m) => m.DraftView));
const AwardsView = lazyView(() => import("./components/awards-view").then((m) => m.AwardsView));
const LiveView = lazyView(() => import("./components/live-view").then((m) => m.LiveView));


// `initial` is the link this page was opened from, parsed on the server
// (app/page.js) so the first render is already the linked view.
//
// Tapping the title goes home: the page starts over as if opened with no
// link, every view back to its default (a new key remounts it all), at the
// top. Saved preferences (Advanced settings) stay as they are.
export function PlayoffTracker({ initial: linked = null }) {
  const [home, setHome] = useState(0);
  const initial = home ? null : linked;
  const goHome = useCallback(() => {
    setHome((n) => n + 1);
    window.scrollTo({ top: 0 });
  }, []);
  return (
    <VAModeProvider key={home} initialUsgAdj={!!initial?.usg}>
      <Tracker initial={initial} onHome={goHome} />
      {/* Rendered once, here: the sliders icons that open it sit in board
          headers that mount and unmount (the pinned copies) as the page scrolls. */}
      <AdvancedSettingsPanel />
    </VAModeProvider>
  );
}


const SEASONS = Object.keys(HISTORY);
const TABS = [
  ["explore", "Explore"],
  ["live", "Live"],
  ["legacy", "Legacy"],
  ["awards", "Awards"],
  ["college", "College"],
  ["drating", "D Rating"],
  ["usage", "Usage"],
  ["shotzones", "Shot Zones"],
  ["info", "Info"],
  ["tvs", "Trey vs Spencer"],
  ["draft", "Draft"],
];
const TAB_IDS = new Set(TABS.map(([id]) => id));
// Trey vs Spencer holds every draft season under one tab; a link still names
// the season itself (?tab=2025-26), so links from before the merge open it.
const tabFromLink = (t) => (SEASONS.includes(t) ? "tvs" : TAB_IDS.has(t) ? t : "explore");


function Tracker({ initial, onHome }) {
  const [tab, setTab] = useState(() => tabFromLink(initial?.tab));
  // The tab strip scrolls sideways on a phone, so the open tab can sit off
  // its edge — a shared link to College or Draft, or a jump from another
  // tab. Bring it into the strip (never the page: only scrollLeft moves).
  const tabStripRef = useRef(null);
  useEffect(() => {
    const strip = tabStripRef.current;
    const cur = strip?.querySelector('[aria-current="page"]');
    if (!strip || !cur) return;
    const lo = cur.offsetLeft - strip.offsetLeft, hi = lo + cur.offsetWidth;
    if (lo < strip.scrollLeft) strip.scrollLeft = lo;
    else if (hi > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = hi - strip.clientWidth;
  }, [tab]);
  const [tvsSeason, setTvsSeason] = useState(() => (SEASONS.includes(initial?.tab) ? initial.tab : SEASONS[0]));
  // Explore's part of the opening link, handed over once: ExploreView starts
  // from it on its first mount and clears it, so coming back to Explore later
  // resumes normally instead of re-opening the link.
  const [exploreInit, setExploreInit] = useState(() => (initial && !initial.tab ? initial : null));
  const clearExploreInit = useCallback(() => setExploreInit(null), []);

  // The address bar always holds a link to what's on screen: every view
  // reports its part (lib/share-state.js) and the merged state is written
  // here. That makes any URL shareable, and keeps the view across a reload —
  // BuildWatch reloads an open tab whenever a new deployment lands.
  // replaceState, so navigating inside the page doesn't stack history entries.
  const { state: share, report } = useShareStore();
  const { usgAdj } = useVAMode();
  const query = shareQuery({ ...share, tab: tab === "tvs" ? tvsSeason : tab, usg: usgAdj });
  useEffect(() => {
    try {
      if (window.location.search !== query) {
        window.history.replaceState(null, "", window.location.pathname + query);
      }
    } catch {
      // sandboxed frames can refuse history writes — the view still works
    }
  }, [query]);

  // A cross-tab jump: Legacy (and MIP) hand over a player-season and which half of it
  // was being read, and Explore opens its leaderboard there. Held here because
  // the two tabs are siblings — Explore unmounts while Legacy is showing, so
  // it picks the target up on mount.
  const [exploreJump, setExploreJump] = useState(null);
  const goToLeaderboard = useCallback((target) => {
    if (!target?.season) return;
    setExploreJump(target);
    setTab("explore");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, [setTab]);
  const clearExploreJump = useCallback(() => setExploreJump(null), []);

  // The same hand-over into By Player: an armed Player header (a box score's,
  // a category card's rankings — lib/player-nav.js) names a player, and
  // Explore opens their career, on whichever tab the tap happened.
  const [playerJump, setPlayerJump] = useState(null);
  const goToPlayer = useCallback((target) => {
    if (!target?.name && !target?.slug) return;
    setPlayerJump(target);
    setTab("explore");
  }, [setTab]);
  const clearPlayerJump = useCallback(() => setPlayerJump(null), []);

  // And into By Season's game list: a category card's "Recent games" names a
  // player-season and team, and Explore opens that team's games on the
  // player's latest one (lib/games-nav.js).
  const [gameJump, setGameJump] = useState(null);
  const goToRecentGames = useCallback((target) => {
    if (!target?.season || !target?.team) return;
    setGameJump(target);
    setTab("explore");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, [setTab]);
  const clearGameJump = useCallback(() => setGameJump(null), []);

  // The other direction: a player card's award box (award-boxes.js) opens the
  // Awards tab on that award, season and player.
  const [awardFocus, setAwardFocus] = useState(null);
  const goToAward = useCallback((target) => {
    if (!target?.season || !target?.award) return;
    setAwardFocus(target);
    setTab("awards");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, [setTab]);
  const clearAwardFocus = useCallback(() => setAwardFocus(null), []);

  // The Live tab reads "NBA Today" once the night's games are over (see
  // LiveView). Asked once here so the label is right before the tab is
  // opened; LiveView keeps it current from its own polling after that.
  // `liveNight` is the finished slate the tab shows box scores for, so
  // About Last Night (Explore) knows when a player's game is over there.
  const [liveMode, setLiveMode] = useState("live");
  // The masthead's dateline: today in Eastern time, set after the first
  // render so the server's clock and the phone's never disagree in hydration.
  const [dateline, setDateline] = useState("\u00a0");
  useEffect(() => {
    setDateline(new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" }));
  }, []);
  const [liveNight, setLiveNight] = useState(null);
  const onLiveData = useCallback((d) => {
    if (!d?.mode) return;
    setLiveMode(d.mode);
    setLiveNight(d.mode === "upnext" ? d.prev?.date || null : d.games?.some((g) => g.gameStatus === 3) ? d.date : null);
  }, []);
  useEffect(() => {
    fetch("/api/live").then((r) => r.json()).then(onLiveData).catch(() => {});
  }, [onLiveData]);
  // About Last Night's tap: the Live tab, with that player's card open.
  const [liveFocus, setLiveFocus] = useState(null);
  const goToLive = useCallback((target) => {
    setLiveFocus(target);
    setTab("live");
  }, [setTab]);
  const clearLiveFocus = useCallback(() => setLiveFocus(null), []);

  return (
    <ShareProvider value={report}>
    <AwardNavProvider value={goToAward}>
    <PlayerNavProvider value={goToPlayer}>
    <GamesNavProvider value={goToRecentGames}>
    <div className="min-h-screen bg-stone-100">
      <div className="max-w-2xl mx-auto px-4 py-6">
        {/* A newspaper nameplate: "Trey’s" in italic between two hairlines,
            the title large under it, then a dateline between rules (today's
            date, Eastern, the NBA's day, on the left; the paper's beat on the
            right) sitting on the section strip's double rule. */}
        <header className="mb-0 text-center">
          <Link href="/" onClick={(e) => { e.preventDefault(); onHome(); }} className="block">
            <div className="flex items-center gap-3 mb-0.5" aria-hidden="true">
              <span className="flex-1 h-px bg-stone-400" />
              <span className="font-display italic text-lg font-bold text-stone-700 leading-none">Trey&rsquo;s</span>
              <span className="flex-1 h-px bg-stone-400" />
            </div>
            <h1 className="font-display text-[34px] sm:text-[44px] font-black text-stone-900 leading-[1.05] tracking-tight">
              <span className="sr-only">Trey&rsquo;s </span>Value Added Tracker
            </h1>
          </Link>
          <div className="mt-1.5 py-1 flex items-baseline justify-between gap-3 border-t border-stone-900 text-[10px] uppercase tracking-wider text-stone-600 tabular-nums">
            <span className="whitespace-nowrap">{dateline}</span>
            <span className="whitespace-nowrap">NBA Box Score</span>
          </div>
        </header>

        {/* Share sits at the strip's right end, outside the scrolling part, so
            it stays put while the tabs scroll under it. */}
        <nav aria-label="Sections" className="flex items-center border-t border-b-[3px] border-double border-stone-900 mb-5">
        <div ref={tabStripRef} className="flex flex-1 min-w-0 overflow-x-auto no-scrollbar">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? "page" : undefined}
              onClick={() => setTab(id)}
              className={`px-3 py-2 text-[11px] font-bold uppercase tracking-widest whitespace-nowrap ${tab === id ? "bg-stone-900 text-white" : "text-stone-500"}`}
            >
              {id === "live" && liveMode === "live" && <span className="text-red-600 mr-1" aria-hidden="true">•</span>}
              {id === "live" && liveMode === "upnext" ? "NBA Today" : label}
            </button>
          ))}
        </div>
        <ShareButton query={query} />
        </nav>

        <main>

        {/* Trey vs Spencer: which draft season, then Advanced settings (a
            season page has no board header to carry the button). */}
        {tab === "tvs" && (
          <>
            <div className="mb-2 flex gap-1.5" role="tablist" aria-label="Draft season">
              {SEASONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={tvsSeason === s}
                  onClick={() => setTvsSeason(s)}
                  className={`flex-1 text-[10px] font-bold uppercase tracking-widest px-3 py-2 border ${tvsSeason === s ? "bg-stone-900 text-white border-stone-900" : "bg-white text-stone-600 border-stone-300 hover:bg-stone-50"}`}
                >{s}</button>
              ))}
            </div>
            {/* A season page has no board header of its own, so the settings
                button sits under the season picker instead. */}
            <div className="mb-4 flex justify-end"><AdvancedSettingsButton /></div>
          </>
        )}

        <TabBoundary key={tab}>
        {tab === "explore" ? <ExploreView jump={exploreJump} onJumpHandled={clearExploreJump} playerJump={playerJump} onPlayerJumpHandled={clearPlayerJump} gameJump={gameJump} onGameJumpHandled={clearGameJump} initial={exploreInit} onInitHandled={clearExploreInit} liveNight={liveNight} onOpenInLive={goToLive} />
          : tab === "legacy" ? <LegacyView onGoToLeaderboard={goToLeaderboard} /> : tab === "awards" ? <AwardsView onGoToLeaderboard={goToLeaderboard} focus={awardFocus} onFocusHandled={clearAwardFocus} /> : tab === "college" ? <CollegeView /> : tab === "drating" ? <DRatingView /> : tab === "live" ? <LiveView onData={onLiveData} focus={liveFocus} onFocusHandled={clearLiveFocus} /> : tab === "usage" ? <UsageView /> : tab === "draft" ? <DraftView /> : tab === "shotzones" ? <ShotZonesView /> : tab === "info" ? <InfoView /> : <HistoryView season={tvsSeason} />}
        </TabBoundary>
        </main>
      </div>
    </div>
    </GamesNavProvider>
    </PlayerNavProvider>
    </AwardNavProvider>
    </ShareProvider>
  );
}


// Shares the current view: the phone's share sheet where there is one (the
// link then previews in Messages, Slack, …), otherwise a copy to the
// clipboard. The URL is the address bar's, which already describes the view.
function ShareButton({ query }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);
  const onShare = async () => {
    const url = window.location.origin + window.location.pathname + query;
    if (navigator.share && window.matchMedia?.("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title: "Value Added Tracker", url });
        return;
      } catch (e) {
        if (e?.name === "AbortError") return; // the reader closed the sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      window.prompt("Copy this link:", url);
    }
  };
  return (
    <button
      type="button"
      onClick={onShare}
      aria-label={copied ? "Link copied" : "Share a link to this view"}
      title={copied ? "Link copied" : "Share"}
      className="shrink-0 ml-1 flex items-center px-2 py-2 text-stone-500 border-l border-stone-300 hover:text-stone-900"
    >
      {/* Icon only, to save room in the tab row; a check stands in for
          "Copied" so the button keeps its width. */}
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {copied
          ? <path d="M3 8.5 6.5 12 13 4.5" />
          : <path d="M8 10V2M4.5 5.5 8 2l3.5 3.5M3 9v4.5h10V9" />}
      </svg>
      <span className="sr-only" aria-live="polite">{copied ? "Link copied" : ""}</span>
    </button>
  );
}
