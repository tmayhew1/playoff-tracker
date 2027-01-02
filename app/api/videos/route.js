import { isRecent, videosOn } from "../_lib/nba-videos";
import { seasonOf } from "../../lib/regular-season-games";

export const runtime = "nodejs";
export const maxDuration = 30;

// The NBA's YouTube videos of one date's games (/api/videos?date=YYYY-MM-DD,
// Eastern): [{ id, title }], matched to games and players in
// app/lib/game-videos.js. This season's dates only, which also keeps a stray
// request from spending the day's searches.
export async function GET(req) {
  const date = new URL(req.url).searchParams.get("date") || "";
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`) : null;
  if (!at || Number.isNaN(+at) || at > Date.now() + 864e5 || seasonOf(at) !== seasonOf()) {
    return Response.json({ error: "a date this season required" }, { status: 400 });
  }
  try {
    const videos = await videosOn(date);
    const ttl = isRecent(date) || !videos.length ? 900 : 86400;
    return Response.json({ date, videos }, { headers: { "Cache-Control": `public, max-age=300, s-maxage=${ttl}` } });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
