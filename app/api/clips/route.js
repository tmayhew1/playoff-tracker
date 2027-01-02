import { espnBoxUrls, fetchEspn } from "../_lib/espn-box";
import { parseClips } from "../_lib/clips";

export const runtime = "nodejs";
export const maxDuration = 15;

// A finished game's highlight clips, by player (/api/clips?gameId=<ESPN event
// id>), each a link to ESPN. Asked when a player's card is opened. Not baked:
// ESPN adds clips for hours after a game and removes them after the season,
// so a baked list would miss some and go on to hold dead links.
const ESPN_ID_RE = /^\d{9}$/;

export async function GET(req) {
  const gameId = new URL(req.url).searchParams.get("gameId") || "";
  if (!ESPN_ID_RE.test(gameId)) return Response.json({ error: "ESPN gameId required" }, { status: 400 });
  try {
    const clips = parseClips(await fetchEspn(espnBoxUrls(gameId)[0]));
    return Response.json({ gameId, clips }, { headers: { "Cache-Control": "public, max-age=300, s-maxage=900, stale-while-revalidate=3600" } });
  } catch (e) {
    return Response.json({ error: e.message }, { status: 502 });
  }
}
