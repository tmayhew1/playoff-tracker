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


// Every segment gets its code, even a sliver. Each label starts centered under
// its segment; where two would overlap they are pushed apart as little as they
// need (keeping career order, so leader lines never cross) and kept inside the
// bar. A label that had to move is joined to its segment by a leader line.
//
// Returns [{ team, x, anchor }]: x the label's center, anchor the segment's
// center, both in px. If there are more codes than fit side by side, they are
// spaced evenly across the width and may touch.
export function placeAllLabels(segments, width, labelW, gap = 3) {
  if (!(width > 0) || !segments.length) return [];
  const ideal = [];
  let acc = 0;
  for (const t of segments) {
    ideal.push((acc + t.share / 2) * width);
    acc += t.share;
  }
  const xs = spreadLabels(ideal, width, labelW, gap);
  return segments.map((t, i) => ({ team: t.team, x: xs[i], anchor: ideal[i] }));
}


// The packing behind placeAllLabels: given each label's ideal center (in
// order), the centers after pushing overlapping labels apart as little as they
// need, kept inside [0, width].
export function spreadLabels(ideal, width, labelW, gap = 3) {
  const n = ideal.length;
  if (!(width > 0) || !n) return [];
  const step = Math.min(labelW + gap, width / n);
  const edge = Math.min(labelW, step) / 2;
  const lo = edge, hi = width - edge;
  // Clusters of labels that touch, each placed at the mean of its members'
  // ideal positions (offset by their place in the cluster), merged with the
  // cluster before it while they overlap.
  const clusters = [];
  const placeOf = (c) => {
    const len = c.end - c.start;
    let sum = 0;
    for (let i = c.start; i < c.end; i++) sum += ideal[i] - (i - c.start) * step;
    return Math.max(lo, Math.min(hi - (len - 1) * step, sum / len));
  };
  for (let i = 0; i < n; i++) {
    let c = { start: i, end: i + 1 };
    c.first = placeOf(c);
    while (clusters.length) {
      const prev = clusters[clusters.length - 1];
      const prevLast = prev.first + (prev.end - prev.start - 1) * step;
      if (c.first - prevLast >= step - 1e-9) break;
      clusters.pop();
      c = { start: prev.start, end: c.end };
      c.first = placeOf(c);
    }
    clusters.push(c);
  }
  const out = new Array(n);
  for (const c of clusters) for (let i = c.start; i < c.end; i++) out[i] = c.first + (i - c.start) * step;
  return out;
}


// Codes on both sides of the bar: if every code fits straight under its
// segment, they all stay below. If any would have to move, they alternate
// below and above (earliest team below), which halves the crowding on each
// side, and each side is then spread like placeAllLabels. Returns
// { below, above }, each [{ team, x, anchor }].
export function placeTwoSided(segments, width, labelW, gap = 3) {
  const one = placeAllLabels(segments, width, labelW, gap);
  if (one.every((l) => Math.abs(l.x - l.anchor) < 0.5)) return { below: one, above: [] };
  const side = (k) => {
    const pick = one.filter((_, i) => i % 2 === k);
    const xs = spreadLabels(pick.map((l) => l.anchor), width, labelW, gap);
    return pick.map((l, i) => ({ ...l, x: xs[i] }));
  };
  return { below: side(0), above: side(1) };
}


// How strongly a team's segment is colored for the value it added per game:
// faint at or below zero, full at STRONG_VA_PER_G and above, in between on a
// straight line. A fixed scale, not one per player, so the same VA per game
// looks the same on every career.
export const STRONG_VA_PER_G = 5;
export const FAINT = 0.3;
export function barStrength(vaPerG) {
  if (!(vaPerG > 0)) return FAINT;
  return FAINT + (1 - FAINT) * Math.min(1, vaPerG / STRONG_VA_PER_G);
}
