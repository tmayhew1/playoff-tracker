import { titleDate } from "../../lib/game-videos";

// The NBA YouTube channel's videos of one date's games, off the YouTube Data
// API. Only ids and titles are read; the video plays in YouTube's own player.
//
// Needs YOUTUBE_API_KEY. Without it there are no videos, and the box scores
// look as they did.
//
// Two ways in, for the daily limits (10,000 list calls, 100 searches): the
// last few days come off the channel's list of uploads, newest first, asked
// again every 15 minutes since videos go up through the night. An older date
// takes a search, kept a week: YouTube allows 30 days at most.

const API = "https://youtube.googleapis.com/youtube/v3";
const CHANNEL = "UCWJ2lWNubArHWmf3FIHbfcQ"; // youtube.com/@NBA
const UPLOADS = CHANNEL.replace(/^UC/, "UU");
const DAY = 864e5;
const RECENT_DAYS = 3;
const RECENT_PAGES = 4, SEARCH_PAGES = 2; // of 50

export const isRecent = (date, now = Date.now()) => now - Date.parse(`${date}T00:00:00Z`) < (RECENT_DAYS + 1) * DAY;

async function ask(path, params, revalidate) {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
    headers: { "X-Goog-Api-Key": process.env.YOUTUBE_API_KEY },
    signal: AbortSignal.timeout(8000),
    next: { revalidate },
  });
  if (!res.ok) {
    // YouTube's own reason (a key not allowed this API, the day's limit
    // spent) is what tells one refusal from another.
    const why = await res.json().then((d) => d?.error?.details?.find((x) => x.reason)?.reason || d?.error?.errors?.[0]?.reason).catch(() => null);
    throw new Error(`youtube ${res.status}${/^\w+$/.test(why || "") ? ` ${why}` : ""}`);
  }
  return res.json();
}

// Search gives its titles HTML-escaped.
const ENTITIES = { "&amp;": "&", "&#39;": "'", "&quot;": '"', "&lt;": "<", "&gt;": ">" };
const unescape = (s) => (s || "").replace(/&(amp|#39|quot|lt|gt);/g, (e) => ENTITIES[e]);

// [{ id, title }] for the games of `date` (YYYY-MM-DD, Eastern), in the order
// YouTube lists them.
export async function videosOn(date, now = Date.now()) {
  if (!process.env.YOUTUBE_API_KEY) return [];
  const recent = isRecent(date, now);
  const dayStart = Date.parse(`${date}T12:00:00Z`);
  const out = new Map();
  let pageToken = null;
  for (let page = 0; page < (recent ? RECENT_PAGES : SEARCH_PAGES); page++) {
    const more = pageToken ? { pageToken } : {};
    const d = recent
      ? await ask("playlistItems", { part: "snippet", playlistId: UPLOADS, maxResults: 50, ...more }, 900)
      : await ask("search", {
        part: "snippet", channelId: CHANNEL, type: "video", videoEmbeddable: "true", order: "date", maxResults: 50,
        publishedAfter: new Date(dayStart).toISOString(), publishedBefore: new Date(dayStart + 1.5 * DAY).toISOString(), ...more,
      }, 7 * 86400);
    const items = d.items || [];
    for (const { id, snippet: s } of items) {
      const vid = recent ? s?.resourceId?.videoId : id?.videoId;
      const title = unescape(s?.title);
      if (/^[\w-]{11}$/.test(vid || "") && titleDate(title) === date) out.set(vid, { id: vid, title });
    }
    pageToken = d.nextPageToken;
    const oldest = Date.parse(items[items.length - 1]?.snippet?.publishedAt);
    if (!pageToken || oldest < dayStart) break;
  }
  return [...out.values()];
}
