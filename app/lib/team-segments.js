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


// Which segments get their code under them: only those wide enough to hold it,
// centered under the segment. A sliver keeps its color in the bar but goes
// unlabelled, rather than have its code nudged under a neighbour.
//
// `width` and `labelW` are in px; returns [{ team, x }] with x the label's
// center.
export function placeLabels(segments, width, labelW, pad = 2) {
  if (!(width > 0)) return [];
  const out = [];
  let acc = 0;
  for (const t of segments) {
    const w = t.share * width;
    if (w >= labelW + pad) out.push({ team: t.team, x: (acc + t.share / 2) * width });
    acc += t.share;
  }
  return out;
}
