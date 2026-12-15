// The Live tab's slate (app/api/_lib/live-games.js): the NBA and ESPN
// scoreboards read into one game shape, merged, and ordered live-first.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, aheadSlates, tvList, espnCalendarDays, isoClock, parseNbaSchedule, seasonAhead, mergeSlates, parseEspnScoreboard, parseNbaScoreboard, seasonOf, upNextNeeds } from "../app/api/_lib/live-games.js";

const nbaGame = (gameId, status, away, home, extra = {}) => ({
  gameId, gameCode: `20261021/${away}${home}`, gameStatus: status, gameStatusText: extra.text || "",
  period: extra.period || 0, gameClock: extra.clock || "", gameTimeUTC: extra.tip || "2026-10-21T23:30:00Z",
  awayTeam: { teamTricode: away, score: extra.as ?? 0, wins: 1, losses: 0 },
  homeTeam: { teamTricode: home, score: extra.hs ?? 0, wins: 0, losses: 1 },
});
const NBA = {
  scoreboard: {
    gameDate: "2026-10-21",
    games: [
      nbaGame("0022600010", 3, "BOS", "NYK", { text: "Final", as: 110, hs: 104, tip: "2026-10-21T23:00:00Z" }),
      nbaGame("0022600012", 1, "LAL", "GSW", { text: "10:00 pm ET", tip: "2026-10-22T02:00:00Z" }),
      nbaGame("0022600011", 2, "SAS", "DAL", { text: "Q3 5:21", period: 3, clock: "PT05M21.00S", as: 71, hs: 68 }),
      nbaGame("0012600001", 1, "OKC", "HOU", { tip: "2026-10-22T00:00:00Z" }),
    ],
  },
};

const espnEvent = (id, state, away, home, extra = {}) => ({
  id, date: extra.tip || "2026-10-21T23:30Z", season: { type: extra.type ?? 2 },
  competitions: [{
    status: { period: extra.period || 0, displayClock: extra.clock || "0:00", type: { state, name: extra.name || "", shortDetail: extra.detail || "" } },
    competitors: [
      { homeAway: "home", score: String(extra.hs ?? 0), team: { abbreviation: home }, records: [{ type: "total", summary: "0-1" }] },
      { homeAway: "away", score: String(extra.as ?? 0), team: { abbreviation: away }, records: [{ type: "total", summary: "1-0" }] },
    ],
    geoBroadcasts: extra.tv ? [{ market: { type: "National" }, media: { shortName: extra.tv } }, { market: { type: "Home" }, media: { shortName: "KSAT" } }] : [],
  }],
});
const ESPN = {
  day: { date: "2026-10-21" },
  events: [
    espnEvent("401800010", "post", "BOS", "NY", { as: 110, hs: 104, detail: "Final" }),
    espnEvent("401800011", "in", "SA", "DAL", { period: 3, clock: "5:21", as: 71, hs: 68, detail: "5:21 - 3rd", tv: "ESPN" }),
    espnEvent("401800012", "pre", "LAL", "GS", { tip: "2026-10-22T02:00Z", tv: "TNT" }),
    espnEvent("401800013", "in", "MIA", "ORL", { period: 2, name: "STATUS_HALFTIME", detail: "Halftime" }),
  ],
};

test("seasons turn over in the fall", () => {
  assert.equal(seasonOf("2026-10-21"), "2026-27");
  assert.equal(seasonOf("2027-06-10"), "2026-27");
});

test("ESPN's clock reads as the NBA's ISO duration", () => {
  assert.equal(isoClock("5:21"), "PT05M21.00S");
  assert.equal(isoClock("12:00"), "PT12M00.00S");
  assert.equal(isoClock("45.2"), "PT00M45.20S");
  assert.equal(isoClock(""), "");
});

test("the NBA scoreboard: status, clock, records and stage", () => {
  const { date, games } = parseNbaScoreboard(NBA);
  assert.equal(date, "2026-10-21");
  const sas = games.find((g) => g.gameId === "0022600011");
  assert.equal(sas.gameStatus, 2);
  assert.equal(sas.period, 3);
  assert.equal(sas.gameClock, "PT05M21.00S");
  assert.deepEqual(sas.away, { tri: "SAS", score: 71, record: "1-0" });
  assert.equal(sas.boxSrc, null);
  assert.equal(sas.kind, "regular");
  assert.equal(games.find((g) => g.gameId === "0012600001").kind, "preseason");
});

test("the ESPN scoreboard: NBA tricodes, national TV, halftime", () => {
  const { games } = parseEspnScoreboard(ESPN);
  const sas = games.find((g) => g.gameId === "401800011");
  assert.equal(sas.gameStatus, 2);
  assert.equal(sas.away.tri, "SAS");
  assert.equal(sas.gameClock, "PT05M21.00S");
  assert.deepEqual(sas.broadcasters, ["ESPN"]);
  assert.equal(sas.boxSrc, "espn");
  assert.equal(games.find((g) => g.gameId === "401800012").home.tri, "GSW");
  assert.equal(games.find((g) => g.gameId === "401800013").gameStatusText, "Half");
  assert.equal(games.find((g) => g.gameId === "401800010").gameStatus, 3);
});

test("merged: the NBA's games with ESPN's TV, live first, then by tip, then finals", () => {
  const m = mergeSlates(parseNbaScoreboard(NBA), parseEspnScoreboard(ESPN));
  assert.equal(m.source, "nba");
  assert.deepEqual(m.games.map((g) => g.gameId), ["0022600011", "0012600001", "0022600012", "0022600010"]);
  assert.deepEqual(m.games[0].broadcasters, ["ESPN"]);
  assert.deepEqual(m.games[2].broadcasters, ["TNT"]);
});

test("the NBA feed down: ESPN's slate alone", () => {
  const m = mergeSlates(null, parseEspnScoreboard(ESPN));
  assert.equal(m.source, "espn");
  assert.equal(m.games.length, 4);
  assert.ok(m.games.every((g) => g.boxSrc === "espn"));
  assert.equal(m.games[0].gameStatus, 2);
});

test("both feeds down: nothing, and no source", () => {
  const m = mergeSlates(null, null);
  assert.equal(m.source, null);
  assert.deepEqual(m.games, []);
});

test("an empty NBA night is still the NBA's answer", () => {
  const m = mergeSlates({ date: "2026-07-04", games: [] }, null);
  assert.equal(m.source, "nba");
  assert.deepEqual(m.games, []);
});

test("Up Next: a slate all done looks ahead, one not begun looks back, any game on stays Live", () => {
  const g = (gameStatus) => ({ gameStatus });
  assert.equal(upNextNeeds([g(3), g(2), g(1)]), null);
  assert.equal(upNextNeeds([g(3), g(1)]), null);
  assert.deepEqual(upNextNeeds([g(3), g(3)]), { next: true, prev: false });
  assert.deepEqual(upNextNeeds([g(1), g(1)]), { next: false, prev: true });
  assert.deepEqual(upNextNeeds([]), { next: true, prev: true });
});

test("Up Next pages through the feed's own slate still to come, then the later days with games", () => {
  const slate = (date, n = 1) => ({ date, games: Array.from({ length: n }, () => ({ gameStatus: 1 })) });
  const later = [slate("2026-12-10", 13), slate("2026-12-11", 5), slate("2026-12-12", 9), slate("2026-12-13", 2)];
  assert.deepEqual(aheadSlates(null, later, 3).map((s) => s.date), ["2026-12-10", "2026-12-11", "2026-12-12"]);
  assert.deepEqual(aheadSlates(slate("2026-12-09"), later, 3).map((s) => s.date), ["2026-12-09", "2026-12-10", "2026-12-11"]);
  assert.deepEqual(aheadSlates(null, [slate("2026-12-24")], 3).map((s) => s.date), ["2026-12-24"]);
  assert.deepEqual(aheadSlates({ date: "2026-12-09", games: [] }, [], 3), []);
});

test("the season schedule: days after today with known teams, preseason left out", () => {
  const g = (gameId, away, home, extra = {}) => ({ gameId, gameDateTimeUTC: "2026-12-11T00:00:00Z", awayTeam: { teamTricode: away }, homeTeam: { teamTricode: home }, ...extra });
  const data = { leagueSchedule: { gameDates: [
    { gameDate: "10/04/2026 00:00:00", games: [g("0012600001", "BOS", "NYK")] },
    { gameDate: "12/09/2026 00:00:00", games: [g("0022600350", "LAL", "BOS")] },
    { gameDate: "12/10/2026 00:00:00", games: [g("0022600360", "NYK", "CHA", { broadcasters: { nationalBroadcasters: [{ broadcasterDisplay: "ESPN" }] } }), g("0022600361", "CHI", "ORL")] },
    { gameDate: "04/20/2027 00:00:00", games: [g("0042600101", "", "")] },
    { gameDate: "04/21/2027 00:00:00", games: [g("0042600111", "OKC", "MEM", { gameStatusText: "TBD" })] },
  ] } };
  const slates = parseNbaSchedule(data, "2026-12-09");
  assert.deepEqual(slates.map((s) => s.date), ["2026-12-10", "2027-04-21"]);
  assert.deepEqual(slates[0].games.map((x) => x.broadcasters), [["ESPN"], ["League Pass"]]);
  assert.equal(slates[1].games[0].kind, "playoffs");
  assert.equal(slates[1].games[0].gameStatusText, "TBD");
  assert.equal(slates[0].games[0].gameStatus, 1);
});

test("the season pager keeps the live feed's days and adds the schedule's after them, with current records", () => {
  const side = (tri, record = null) => ({ tri, record });
  const ahead = [{ date: "2026-12-10", games: [{ away: side("NYK", "12-11"), home: side("CHA", "5-16") }] }];
  const schedule = [
    { date: "2026-12-10", games: [{ away: side("NYK"), home: side("CHA") }] },
    { date: "2026-12-12", games: [{ away: side("CHA"), home: side("BOS") }] },
  ];
  const days = seasonAhead(ahead, schedule);
  assert.deepEqual(days.map((d) => d.date), ["2026-12-10", "2026-12-12"]);
  assert.equal(days[0], ahead[0]);
  assert.deepEqual(days[1].games[0].away, { tri: "CHA", record: "5-16" });
  assert.deepEqual(days[1].games[0].home, { tri: "BOS", record: null });
  assert.deepEqual(seasonAhead([], schedule).map((d) => d.date), ["2026-12-10", "2026-12-12"]);
});

test("ESPN's calendar gives the season's game days after today", () => {
  const data = { leagues: [{ calendar: ["2026-10-21T07:00Z", "2026-12-09T08:00Z", "2026-12-10T08:00Z", "2026-12-10T08:00Z", "2027-04-12T07:00Z", { startDate: "2027-04-14T07:00Z" }, "junk"] }] };
  assert.deepEqual(espnCalendarDays(data, "2026-12-09"), ["2026-12-10", "2027-04-12", "2027-04-14"]);
  assert.deepEqual(espnCalendarDays({}, "2026-12-09"), []);
});

test("days step across months and years", () => {
  assert.equal(addDays("2026-10-31", 1), "2026-11-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(addDays("2026-10-21", -7), "2026-10-14");
});

test("the ESPN scoreboard: a game on local channels only reads League Pass", () => {
  const ev = espnEvent("401800020", "pre", "ORL", "DET", { tip: "2026-11-29T20:00Z" });
  ev.competitions[0].geoBroadcasts = [
    { type: { shortName: "TV" }, market: { type: "Home" }, media: { shortName: "FanDuel SN DET" } },
    { type: { shortName: "TV" }, market: { type: "Away" }, media: { shortName: "FanDuel SN FL" } },
  ];
  ev.competitions[0].broadcasts = [{ market: "home", names: ["FanDuel SN DET"] }];
  const { games } = parseEspnScoreboard({ day: { date: "2026-11-29" }, events: [ev] });
  assert.deepEqual(games[0].broadcasters, ["League Pass"]);
});

test("NBC's games read NBC/Peacock, whichever of its channels the feed names", () => {
  const ev = espnEvent("401800021", "pre", "PHI", "ORL", { tip: "2026-12-14T21:00Z" });
  ev.competitions[0].geoBroadcasts = [
    { type: { shortName: "TV" }, market: { type: "National" }, media: { shortName: "NBCSN" } },
    { type: { shortName: "Streaming" }, market: { type: "National" }, media: { shortName: "Peacock" } },
  ];
  const { games } = parseEspnScoreboard({ day: { date: "2026-12-14" }, events: [ev] });
  assert.deepEqual(games[0].broadcasters, ["NBC/Peacock"]);
  assert.deepEqual(tvList(["NBC", "Peacock", "NBA TV"]), ["NBC/Peacock", "NBA TV"]);
  assert.deepEqual(tvList(["ESPN", "Prime Video"]), ["ESPN", "Prime Video"]);
});
