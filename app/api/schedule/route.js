import { parseNbaSchedule } from "../_lib/live-games";

export const runtime = "nodejs";
export const maxDuration = 15;

// The rest of the season's schedule for NBA Today's day pager: every day
// after today (Eastern) with games, from the NBA's season schedule. One file
// covers the season, so it's read once an hour, not per visit. The live feed
// (/api/live) still supplies the next few days itself, with records and TV;
// this fills in the days past those. An error returns `slates: []` and the
// pager keeps the days it has.

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  Referer: "https://www.nba.com/",
  Origin: "https://www.nba.com",
};

const todayEt = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

export async function GET() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch("https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json", {
      headers: HEADERS, signal: ctrl.signal, next: { revalidate: 3600 },
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const slates = parseNbaSchedule(await res.json(), todayEt());
    return Response.json({ slates, fetchedAt: new Date().toISOString() }, {
      headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" },
    });
  } catch (e) {
    return Response.json({ slates: [], errors: [`schedule: ${e.message}`] }, { status: 502, headers: { "Cache-Control": "no-store" } });
  } finally {
    clearTimeout(t);
  }
}
