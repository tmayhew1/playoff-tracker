import { teamColor, teamInk } from "./format";


// A season row's team code is the team the row was built from: the playoff team
// where there was a run, otherwise whatever the regular-season file carried —
// which for a player traded mid-year is a "2TM"/"3TM" total rather than a
// franchise. Those keep their code but take a neutral grey: the season happened,
// it just cannot be attributed to one set of colors.
export const isMultiTeam = (t) => !t || /^(TOT|\d+TM)$/.test(t);
export const MULTI_TEAM_GREY = "#a8a29e";
export const barColor = (t) => (isMultiTeam(t) ? MULTI_TEAM_GREY : teamColor(t));
// The same team as text on the page: the bar color where it reads, darkened
// where it doesn't (teamInk), and a darker grey for 2TM.
export const barInk = (t) => (isMultiTeam(t) ? "#78716c" : teamInk(t));


// A career split by who it was played for, for a bar drawn on the sum of
// `valueOf` over `scored`.
//
// Ordered by first season over `all` (the whole career), so a career reads left
// to right the way it was played, and the order doesn't reshuffle when `scored`
// is only part of it (Legacy's peak window).
//
// A stint below zero subtracts from the total; it cannot subtract from a bar,
// which has no negative length. It is clamped away and the rest renormalized,
// so the segments fill exactly the bar they sit in. Those stints come back in
// `below`, so a caller that names every team can still name them.
export function splitByTeam(all, scored, valueOf) {
  const by = new Map();
  const at = (key) => {
    if (!by.has(key)) by.set(key, { team: key, value: 0, first: null, seasons: 0 });
    return by.get(key);
  };
  for (const s of all || []) {
    const t = at(s.team || "—");
    if (t.first == null || s.season < t.first) t.first = s.season;
  }
  for (const s of scored || []) {
    const t = at(s.team || "—");
    t.value += valueOf(s) || 0;
    t.seasons += 1;
  }
  const byFirst = (a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0);
  const ordered = [...by.values()].sort(byFirst);
  const pos = ordered.filter((t) => t.value > 0);
  const below = ordered.filter((t) => !(t.value > 0) && t.seasons > 0);
  const sum = pos.reduce((s, t) => s + t.value, 0);
  const segments = sum > 0 ? pos.map((t) => ({ ...t, share: t.value / sum })) : [];
  return { segments, below };
}


// Where to put a label under each segment so none overlap.
//
// Each label wants to sit centered under its segment. Narrow segments crowd
// their neighbours, so labels are pushed apart (left to right, then back from
// the right edge) just far enough to clear each other, and kept inside the bar.
// If there are more labels than the width can hold at all, the smallest
// segments give theirs up first; their color stays in the bar.
//
// `width` and `labelW` are in px; returns [{ team, x }] with x the label's
// center, for the segments that keep a label.
export function placeLabels(segments, width, labelW, gap = 3) {
  if (!(width > 0) || !segments.length) return [];
  const slot = labelW + gap;
  const fit = Math.max(1, Math.floor((width + gap) / slot));
  let keep = segments.map((t, i) => ({ ...t, i }));
  if (keep.length > fit) {
    const big = new Set([...keep].sort((a, b) => b.share - a.share).slice(0, fit).map((t) => t.i));
    keep = keep.filter((t) => big.has(t.i));
  }
  // Wanted centers, from the cumulative shares.
  let acc = 0;
  const center = segments.map((t) => {
    const c = (acc + t.share / 2) * width;
    acc += t.share;
    return c;
  });
  const half = labelW / 2;
  const xs = keep.map((t) => Math.min(width - half, Math.max(half, center[t.i])));
  for (let k = 1; k < xs.length; k++) xs[k] = Math.max(xs[k], xs[k - 1] + slot);
  if (xs.length) xs[xs.length - 1] = Math.min(xs[xs.length - 1], width - half);
  for (let k = xs.length - 2; k >= 0; k--) xs[k] = Math.min(xs[k], xs[k + 1] - slot);
  return keep.map((t, k) => ({ team: t.team, x: xs[k] }));
}
