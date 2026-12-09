import { addDays, espnCalendarDays, parseEspnScoreboard, parseNbaSchedule, sortSlate } from "../_lib/live-games";

export const runtime = "nodejs";
export const maxDuration = 15;

// The rest of the season's schedule for NBA Today's day pager: every day
// after today (Eastern) with games. The live feed (/api/live) supplies the
// next few days itself, with records and TV; this fills in the days past
// those.
//
// The NBA's season schedule (one file, read once an hour) comes first, with
// every game. The NBA can refuse a datacenter's request, so ESPN stands in:
// its scoreboard's calendar names the season's game days, returned with
// `games: null`, and the page asks for a day's games (?date=YYYY-MM-DD, one
// ESPN request) when it's opened. Failing both, it's every day for the next
// FALLBACK_DAYS, loaded the same way.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const NBA_HEADERS = { "User-Agent": UA, Accept: "application/json, text/plain, */*", Referer: "https://www.nba.com/", Origin: "https://www.nba.com" };
const ESPN_HEADERS = { "User-Agent": UA, Accept: "application/json, text/plain, */*" };
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard";

const todayEt = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

async function fetchJson(url, headers, timeoutMs, init = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal, ...init });
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const FALLBACK_DAYS = 45;
const HOUR = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" };

export async function GET(req) {
  const date = new URL(req.url).searchParams.get("date");
  // One day's games, from ESPN.
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
    try {
      const s = parseEspnScoreboard(await fetchJson(`${ESPN}?dates=${date.replaceAll("-", "")}`, ESPN_HEADERS, 6000, { cache: "no-store" }));
      return Response.json({ date, games: sortSlate(s?.games || []) }, {
        headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" },
      });
    } catch (e) {
      return Response.json({ date, games: null, errors: [`espn: ${e.message}`] }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  }

  const today = todayEt();
  const errors = [];
  try {
    const nba = await fetchJson("https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json", NBA_HEADERS, 8000, { next: { revalidate: 3600 } });
    const slates = parseNbaSchedule(nba, today);
    if (slates.length) return Response.json({ source: "nba", slates }, { headers: HOUR });
    errors.push("nba: no days after today");
  } catch (e) {
    errors.push(`nba: ${e.message}`);
  }
  try {
    const espn = await fetchJson(ESPN, ESPN_HEADERS, 6000, { next: { revalidate: 3600 } });
    const days = espnCalendarDays(espn, today);
    if (days.length) {
      return Response.json({ source: "espn", slates: days.map((d) => ({ date: d, games: null })), errors }, { headers: HOUR });
    }
    errors.push("espn: no calendar");
  } catch (e) {
    errors.push(`espn: ${e.message}`);
  }
  // Neither named the days: every day for the next FALLBACK_DAYS, each
  // loaded when opened (an off day reads "No games this day").
  return Response.json({
    source: "days", slates: Array.from({ length: FALLBACK_DAYS }, (_, i) => ({ date: addDays(today, i + 1), games: null })), errors,
  }, { headers: { "Cache-Control": "public, s-maxage=600" } });
}
