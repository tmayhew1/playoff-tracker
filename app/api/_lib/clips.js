// ESPN's highlight clips of one game, each put to the player it shows.
//
// A game's summary (the same payload the box score is read from) lists its
// clips by headline — "Ausar Thompson denies New Orleans Pelicans with block"
// — with no player id. ESPN writes them subject first, so a clip belongs to
// the player its headline opens with. One that opens with anyone or anything
// else ("Pelicans vs. Pistons: Game Highlights") is left out: a missing clip
// is better than another player's.
//
// Only the headline and ESPN's own page for the clip are passed on. The video
// stays on ESPN.

// Names ESPN's headlines use that aren't part of the player's own.
const NICKNAMES = {
  wemby: "Victor Wembanyama",
  kat: "Karl-Anthony Towns",
  sga: "Shai Gilgeous-Alexander",
  kd: "Kevin Durant",
  steph: "Stephen Curry",
};

const SUFFIX = /^(jr|sr|ii|iii|iv)$/i;
// "Wemby's" -> Wemby, "P.J." -> PJ, accents and suffixes off; case is kept.
const words = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/['’]s\b/g, "").replace(/[.'’]/g, "")
  .split(/[^A-Za-z0-9]+/).filter((w) => w && !SUFFIX.test(w));
const lower = (ws) => ws.map((w) => w.toLowerCase());
const opens = (head, name) => name.length > 0 && name.every((w, i) => head[i] === w);

// The name in `names` a headline opens with, or null. A full name is enough;
// a first or last name alone must be one player's in this game, and must not
// run on into another capitalized word ("Orlando Magic ...", or a "Jalen
// Green" who isn't in the box).
export function clipPlayer(headline, names) {
  const raw = words(headline), head = lower(raw);
  const roster = names.map((name) => ({ name, parts: lower(words(name)) }));
  const full = roster.filter((p) => opens(head, p.parts)).sort((a, b) => b.parts.length - a.parts.length)[0];
  if (full) return full.name;
  const nick = NICKNAMES[head[0]];
  if (nick) {
    const key = lower(words(nick)).join(" ");
    return roster.find((p) => p.parts.join(" ") === key)?.name || null;
  }
  const part = roster.flatMap((p) => (p.parts.length > 1 ? [[p.parts[0]], p.parts.slice(1)] : []).map((ws) => ({ name: p.name, ws })))
    .filter(({ ws }) => opens(head, ws) && !/^[A-Z]/.test(raw[ws.length] || ""));
  return new Set(part.map((p) => p.name)).size === 1 ? part[0].name : null;
}

// An ESPN summary -> [{ id, player, title, seconds, url }], in ESPN's order.
export function parseClips(summary, now = Date.now()) {
  const names = (summary?.boxscore?.players || [])
    .flatMap((t) => (t.statistics || []).flatMap((g) => (g.athletes || []).map((a) => a.athlete?.displayName)))
    .filter(Boolean);
  const out = [];
  for (const v of summary?.videos || []) {
    const url = v.links?.web?.href;
    if (!v.headline || !/^https:\/\/www\.espn\.com\//.test(url || "")) continue;
    // ESPN takes a season's clips down after it ends.
    if (Date.parse(v.timeRestrictions?.expirationDate) < now) continue;
    const player = clipPlayer(v.headline, names);
    if (player) out.push({ id: String(v.id), player, title: v.headline.trim(), seconds: v.duration || null, url });
  }
  return out;
}
