"use client";

import { normalizeName } from "./format";

// The context card a trend bar's "Go →" was reading when it moved the page to
// another season (Passing, with or without AST picked, /G on or off). The
// navigation itself only names a player and a season, and the breakdown it
// opens mounts somewhere else in the tree (the By Season board, the By Player
// career table, a playoff drill-in), so the card rides across in this one-slot
// handoff: the Go writes it, and the first breakdown that opens for that same
// player-season with its league context loaded takes it and reopens the card
// as it was. It expires quickly, so a navigation that lands nowhere can't
// reopen a card on some later, unrelated tap.
const TTL_MS = 15000;
let slot = null;

export function handOffCard(target, card) {
  slot = target && card ? { ...card, slug: target.slug || null, name: target.name || null, season: target.season || null, at: Date.now() } : null;
}

// The handed-off card for this player-season, once: null when there is none,
// it has expired, or it is for someone else. `mountedAt` is when the asking
// breakdown first rendered: only one that opened after the Go can take it, so
// the card the Go was pressed in (whose season prop can flip to the target's
// a render before it unmounts) never reopens itself.
export function takeCard(self, season, mountedAt) {
  if (!slot) return null;
  if (Date.now() - slot.at > TTL_MS) { slot = null; return null; }
  if (!(mountedAt >= slot.at)) return null;
  if (!self || !season || slot.season !== season) return null;
  const same = (slot.slug && self.slug) ? slot.slug === self.slug
    : !!slot.name && normalizeName(slot.name) === normalizeName(self.name || "");
  if (!same) return null;
  const card = slot;
  slot = null;
  return card;
}
