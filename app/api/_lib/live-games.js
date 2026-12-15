// Today's slate for the Live tab, read from two feeds into one game shape:
// the NBA's live scoreboard (cdn.nba.com, todaysScoreboard_00.json) first,
// ESPN's scoreboard as the fallback when the NBA blocks the request, and as
// the source of national TV either way (the NBA scoreboard carries none).
//
// A game comes out the way LiveGameBanner reads one: gameStatus 1/2/3
// (scheduled / in progress / final), the clock as an ISO duration
// ("PT05M21.00S"), and `boxSrc: "espn"` on games whose id is an ESPN event id,
// so the box score request skips the NBA CDN.

const ESPN_TO_NBA = { GS: "GSW", NJ: "NJN", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };
const toNba = (a) => ESPN_TO_NBA[a] || a;

// NBC's games air on NBC, NBCSN and Peacock at once, and the feeds name
// whichever one they like ("NBCSN" on ESPN for a Peacock night). One label
// for all of them, so a fan knows where to look.
const NBC_RE = /^(nbc( sports)?|nbcsn|peacock|nbc\s*\/\s*peacock)$/i;
export const tvName = (name) => (NBC_RE.test(String(name).trim()) ? "NBC/Peacock" : name);
export const tvList = (names) => [...new Set(names.filter(Boolean).map(tvName))];

// The NBA's game id prefix names the stage: 001 preseason, 002 regular season
// (NBA Cup included), 003 All-Star, 004 playoffs, 005 play-in. ESPN's season
// type: 1 preseason, 2 regular, 3 postseason, 5 play-in.
const NBA_KIND = { "001": "preseason", "002": "regular", "003": "allstar", "004": "playoffs", "005": "playin" };
const ESPN_KIND = { 1: "preseason", 2: "regular", 3: "playoffs", 4: "allstar", 5: "playin" };

// The season a date belongs to; the new one starts in September.
export function seasonOf(date) {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
  const start = m >= 9 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

// ESPN's "5:21" (or "45.2" under a minute) as the NBA's "PT05M21.00S".
export function isoClock(display) {
  if (!display) return "";
  const s = String(display).trim();
  const [m, sec] = s.includes(":") ? s.split(":") : ["0", s];
  const mins = parseInt(m, 10) || 0;
  const secs = parseFloat(sec) || 0;
  return `PT${String(mins).padStart(2, "0")}M${secs.toFixed(2).padStart(5, "0")}S`;
}

export function parseNbaScoreboard(data) {
  const sb = data?.scoreboard;
  if (!sb) return null;
  const side = (t) => ({
    tri: t?.teamTricode || "",
    score: t?.score ?? 0,
    record: t?.wins != null && t?.losses != null ? `${t.wins}-${t.losses}` : null,
  });
  const games = (sb.games || []).map((g) => ({
    gameId: g.gameId,
    gameCode: g.gameCode || null,
    kind: NBA_KIND[String(g.gameId || "").slice(0, 3)] || "regular",
    gameStatus: g.gameStatus,
    gameStatusText: (g.gameStatusText || "").trim(),
    period: g.period || 0,
    gameClock: g.gameClock || "",
    gameDateTimeUTC: g.gameTimeUTC || null,
    home: side(g.homeTeam),
    away: side(g.awayTeam),
    broadcasters: [],
    boxSrc: null,
  }));
  return { date: sb.gameDate || null, games };
}

export function parseEspnScoreboard(data) {
  if (!data || !Array.isArray(data.events)) return null;
  const games = [];
  for (const ev of data.events) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;
    const st = comp.status || ev.status || {};
    const state = st.type?.state;
    const gameStatus = state === "in" ? 2 : state === "post" ? 3 : 1;
    const side = (homeAway) => {
      const c = (comp.competitors || []).find((x) => x.homeAway === homeAway) || {};
      const rec = (c.records || []).find((r) => r.type === "total" || r.name === "overall") || c.records?.[0];
      return { tri: toNba(c.team?.abbreviation || ""), score: Number(c.score) || 0, record: rec?.summary || null };
    };
    // National TV when there is any, the way /api/scores reads the NBA
    // schedule; a game on local channels only reads "League Pass", which
    // carries every out-of-market game, so each line stays short.
    const nationalRaw = (comp.geoBroadcasts || [])
      .filter((b) => b.market?.type === "National" && !/radio/i.test(b.type?.shortName || ""))
      .map((b) => b.media?.shortName);
    const national = tvList(nationalRaw);
    const broadcasters = national.length ? national : ["League Pass"];
    const halftime = st.type?.name === "STATUS_HALFTIME";
    const endOfPeriod = st.type?.name === "STATUS_END_PERIOD";
    games.push({
      gameId: String(ev.id),
      gameCode: null,
      kind: ESPN_KIND[ev.season?.type] || "regular",
      gameStatus,
      gameStatusText: halftime ? "Half" : endOfPeriod ? `End of Q${st.period}` : st.type?.shortDetail || "",
      period: st.period || 0,
      gameClock: gameStatus === 2 ? isoClock(st.displayClock) : "",
      gameDateTimeUTC: ev.date || comp.date || null,
      home: side("home"),
      away: side("away"),
      broadcasters,
      boxSrc: "espn",
    });
  }
  const day = data.day?.date || null;
  return { date: day, games };
}

// The NBA's season schedule (cdn.nba.com, scheduleLeagueV2.json) as slates
// for the Up Next pager: every day after `after` (YYYY-MM-DD, Eastern) with a
// game whose teams are known, in order, each game in the shape above. Days
// come from the schedule's own Eastern dates ("12/10/2026 00:00:00");
// preseason games and playoff games still waiting on their teams are left
// out. Records here go stale as the season goes on, so they're left for the
// page to fill from the live feed's.
export function parseNbaSchedule(data, after) {
  const out = [];
  for (const gd of data?.leagueSchedule?.gameDates || []) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(gd.gameDate || "");
    const iso = /^\d{4}-\d{2}-\d{2}/.exec(gd.gameDate || "");
    if (!m && !iso) continue;
    const date = m ? `${m[3]}-${m[1]}-${m[2]}` : iso[0];
    if (date <= after) continue;
    const games = (gd.games || [])
      .map((g) => {
        const kind = NBA_KIND[String(g.gameId || "").slice(0, 3)] || "regular";
        const [home, away] = [g.homeTeam?.teamTricode, g.awayTeam?.teamTricode];
        if (kind === "preseason" || !home || !away) return null;
        const bc = g.broadcasters || {};
        const national = tvList([...(bc.nationalBroadcasters || []), ...(bc.nationalOttBroadcasters || [])]
          .map((b) => b.broadcasterDisplay));
        return {
          gameId: g.gameId,
          gameCode: g.gameCode || null,
          kind,
          gameStatus: 1,
          gameStatusText: /tbd/i.test(g.gameStatusText || "") ? "TBD" : "",
          period: 0,
          gameClock: "",
          gameDateTimeUTC: g.gameDateTimeUTC || null,
          home: { tri: home, score: 0, record: null },
          away: { tri: away, score: 0, record: null },
          broadcasters: national.length ? national : ["League Pass"],
          boxSrc: null,
        };
      })
      .filter(Boolean);
    if (games.length) out.push({ date, games: sortSlate(games) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ESPN's scoreboard lists the season's game days in `leagues[0].calendar`
// ("2026-12-10T08:00Z", the day's start in UTC, or { startDate } on some
// feeds). The ones after `after` (YYYY-MM-DD, Eastern), in order, as dates.
export function espnCalendarDays(data, after) {
  const cal = data?.leagues?.[0]?.calendar || [];
  const days = cal
    .map((c) => (typeof c === "string" ? c : c?.startDate || c?.date || ""))
    .map((c) => c.slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d > after);
  return [...new Set(days)].sort();
}

// The Up Next pager's whole run of days: the live feed's next few (`ahead`,
// which carry records and TV as of now) and then the season schedule's days
// past the last of them (`schedule`, from parseNbaSchedule, or days alone,
// `games: null`, still to load). A schedule game
// takes each team's record from the most recent one in `known` (slates,
// nearest first), the record it carries into its next game.
export function seasonAhead(ahead, schedule, known = ahead) {
  const last = ahead.at(-1)?.date || "";
  const record = new Map();
  for (const sl of known) {
    for (const g of sl?.games || []) {
      for (const side of [g.away, g.home]) if (side?.record && !record.has(side.tri)) record.set(side.tri, side.record);
    }
  }
  const fill = (side) => (side.record || !record.has(side.tri) ? side : { ...side, record: record.get(side.tri) });
  const later = schedule
    .filter((sl) => sl.date > last)
    .map((sl) => (sl.games ? { ...sl, games: sl.games.map((g) => ({ ...g, away: fill(g.away), home: fill(g.home) })) } : sl));
  return [...ahead, ...later];
}

const pairKey = (g) => `${g.away.tri}@${g.home.tri}`;

// The NBA's slate with ESPN's TV listings laid over it; ESPN's slate alone
// when the NBA's didn't load. Live games first, then upcoming by tip, then
// finals, so the page reads top-down as "on now / later / done".
export function mergeSlates(nba, espn) {
  let games;
  let source;
  if (nba?.games?.length || (nba && !espn?.games?.length)) {
    const tv = new Map((espn?.games || []).map((g) => [pairKey(g), g.broadcasters]));
    games = nba.games.map((g) => ({ ...g, broadcasters: tv.get(pairKey(g)) || g.broadcasters }));
    source = "nba";
  } else {
    games = espn?.games || [];
    source = espn ? "espn" : null;
  }
  return { date: (source === "nba" ? nba?.date : espn?.date) || nba?.date || espn?.date || null, games: sortSlate(games), source };
}

export function sortSlate(games) {
  const rank = { 2: 0, 1: 1, 3: 2 };
  const tip = (g) => (g.gameDateTimeUTC ? Date.parse(g.gameDateTimeUTC) : 0);
  return games.sort((a, b) => (rank[a.gameStatus] ?? 3) - (rank[b.gameStatus] ?? 3) || tip(a) - tip(b));
}

// "2026-10-21" moved n days.
export function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// The Up Next pager's slates: the feed's own slate first when it's still to
// come (`own`, else null), then the later days with games (`later`, nearest
// first), `n` in all.
export function aheadSlates(own, later, n) {
  return [own, ...later].filter((s) => s?.games?.length).slice(0, n);
}

// Once nothing is on, the Live tab turns into Up Next: the next slate to
// come and the last one played. Which of the two the feed's own slate is
// depends on where the day stands: every game final, it's the last one played
// and the next is still to find; none started yet (the feed has rolled over
// to a new day), it's the next one and the last is to find; an off day, both
// are. A slate with games both done and to come, or any game on, stays Live.
// Returns null for Live, else which neighbors to look up.
export function upNextNeeds(games) {
  if (games.some((g) => g.gameStatus === 2)) return null;
  if (!games.length) return { next: true, prev: true };
  if (games.every((g) => g.gameStatus === 3)) return { next: true, prev: false };
  if (games.every((g) => g.gameStatus === 1)) return { next: false, prev: true };
  return null;
}
