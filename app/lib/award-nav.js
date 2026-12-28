"use client";

import { createContext, useContext, useSyncExternalStore } from "react";

// The way into the Awards tab from anywhere on the page: a player card's award
// box calls goToAward({ award: "mvp" | "mip", season, slug }) and the tracker
// switches tabs and hands the target to the Awards view.
const AwardNavContext = createContext(null);

export const AwardNavProvider = AwardNavContext.Provider;
export const useAwardNav = () => useContext(AwardNavContext);

// The same for a 2026-27 card, whose awards haven't been voted: its award box
// calls openLookAhead({ award, slug }) and Explore opens the Look Ahead on that
// board with the player open. Only Explore provides it.
const LookAheadNavContext = createContext(null);

export const LookAheadNavProvider = LookAheadNavContext.Provider;
export const useLookAheadNav = () => useContext(LookAheadNavContext);

// Which way the 2026-27 All-Star odds are read: 12 a conference (true) or the
// 24 likeliest league-wide. One choice for the page, set on the All-Star board,
// so a player's card shows the same odds as the board it opens.
let _split = true;
const _splitSubs = new Set();
const subscribeSplit = (fn) => { _splitSubs.add(fn); return () => _splitSubs.delete(fn); };
export const setAllStarSplit = (v) => { _split = v; _splitSubs.forEach((fn) => fn()); };
export const useAllStarSplit = () => useSyncExternalStore(subscribeSplit, () => _split, () => true);
