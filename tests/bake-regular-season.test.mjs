// The regular-season bake (scripts/bake-regular-season-games.mjs) against a
// stubbed ESPN: what it writes, how a season in progress tops up, and that
// the packed box scores read back as the lines /api/regular-season/lines
// gives.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { allSeasons, BAKE_VERSION, BR_MINUTES_RULE, BR_MINUTES_TRIES, bakeSeason, brTri, overlayMinutes, refineMinutes, espnSpelling, fullGame, etInstant, normName, parseBrSchedule, seasonDays, seasonOf } from "../scripts/bake-regular-season-games.mjs";
import { bakedThrough, unpackMonth } from "../app/lib/regular-season-games.js";

const ev = (id, date, home, hs, away, as, { type = 2, completed = true, state } = {}) => ({
  id, date, season: { type },
  competitions: [{
    status: { type: { completed, state: state || (completed ? "post" : "pre") } },
    notes: [],
    competitors: [
      { homeAway: "home", score: String(hs), team: { abbreviation: home } },
      { homeAway: "away", score: String(as), team: { abbreviation: away } },
    ],
  }],
});

// ESPN's summary: away side first, a starter, a bench player and a DNP each.
const summary = (away, home) => ({
  boxscore: {
    players: [away, home].map((abbr) => ({
      team: { abbreviation: abbr },
      statistics: [{
        names: ["MIN", "FG", "3PT", "FT", "OREB", "DREB", "REB", "AST", "STL", "BLK", "TO", "PF", "+/-", "PTS"],
        athletes: [
          { athlete: { displayName: `${abbr} Star` }, starter: true, stats: ["36", "10-20", "3-7", "5-6", "1", "7", "8", "6", "2", "1", "3", "2", "+9", "28"] },
          { athlete: { displayName: "Shared Name" }, starter: false, stats: ["12:30", "2-4", "0-1", "0-0", "0", "2", "2", "1", "0", "0", "1", "1", "-3", "4"] },
          { athlete: { displayName: `${abbr} Bench` }, didNotPlay: true, stats: [] },
        ],
      }],
    })),
  },
});

// A fake ESPN: `days` maps YYYYMMDD -> events; every event has a box score
// except the ids in `noBox`. Records every URL asked.
function espn(days, { noBox = [], failDays = [], noMinutes = [], coreToo = true, brPages = {} } = {}) {
  const asked = [];
  const getJson = async (url) => {
    asked.push(url);
    const day = /dates=(\d{8})/.exec(url)?.[1];
    if (day) {
      if (failDays.includes(day)) throw new Error("HTTP 503");
      return { events: days[day] || [] };
    }
    const id = /event=(\d+)|gameId=(\d+)/.exec(url).slice(1).find(Boolean);
    if (noBox.includes(id)) throw new Error("HTTP 404");
    const e = Object.values(days).flat().find((x) => x.id === id);
    const [h, a] = e.competitions[0].competitors;
    const box = summary(a.team.abbreviation, h.team.abbreviation);
    // The summary for a `noMinutes` game blanks every MIN; the CDN core, when
    // `coreToo`, has the real box (as ESPN's gamepackageJSON).
    if (noMinutes.includes(id)) {
      if (url.includes("summary")) {
        for (const t of box.boxscore.players) for (const at of t.statistics[0].athletes) if (at.stats.length) at.stats[0] = "";
        return box;
      }
      if (!coreToo) throw new Error("HTTP 404");
      return { gamepackageJSON: box };
    }
    return box;
  };
  // basketball-reference: `brPages` maps a URL's last path part to its HTML;
  // anything else is a 404 (a month with no schedule page, a missing box).
  const getText = async (url) => {
    asked.push(url);
    const page = brPages[url.split("/").pop()];
    if (page == null) throw new Error(`HTTP 404 ${url}`);
    return page;
  };
  return { getJson, getText, asked };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rs-bake-"));
const read = (dir, ...p) => JSON.parse(fs.readFileSync(path.join(dir, ...p), "utf8"));

test("seasons and their days", () => {
  assert.equal(seasonOf("2026-10-17"), "2026-27");
  assert.equal(seasonOf("2026-08-01"), "2025-26");
  const days = seasonDays("2025-26");
  assert.equal(days[0], "2025-10-01");
  assert.equal(days.at(-1), "2026-05-31");
  assert.equal(seasonDays("2019-20").at(-1), "2020-08-31");
  const all = allSeasons("2026-10-17");
  assert.equal(all[0], "1999-00");
  assert.equal(all.at(-1), "2026-27");
});

test("a finished season bakes whole: index, months, packed box scores", async () => {
  const out = tmp();
  const { getJson, asked } = espn({
    20251022: [ev("401", "2025-10-22T23:30Z", "NY", 110, "BOS", 104), ev("400", "2025-10-08T23:00Z", "LAL", 99, "GS", 101, { type: 1 })],
    20251101: [ev("402", "2025-11-01T02:30Z", "UTAH", 100, "WSH", 98)], // 10:30pm ET Oct 31
    20251203: [ev("403", "2025-12-04T00:00Z", "SA", 120, "GS", 118)],
  }, { noBox: ["403"] });
  const log = await bakeSeason("2025-26", { getJson, outDir: out, today: "2026-10-17" });
  assert.match(log, /\+3 games \(2 with box scores\) through 2026-05-31, complete; 3 total, 1 without a box score/);
  assert.equal(asked.filter((u) => u.includes("scoreboard")).length, seasonDays("2025-26").length);

  const index = read(out, "2025-26", "index.json");
  assert.equal(index.complete, true);
  assert.equal(bakedThrough(index), "9999-12-31");
  assert.deepEqual(index.games.map((g) => [g.gameId, g.date, g.home.tri, g.away.tri]), [
    ["401", "2025-10-22", "NYK", "BOS"], ["402", "2025-10-31", "UTA", "WAS"], ["403", "2025-12-03", "SAS", "GSW"],
  ]);
  assert.deepEqual(index.noBox, ["403"]);
  assert.deepEqual(fs.readdirSync(path.join(out, "2025-26")).sort(), ["2025-10.json", "2025-12.json", "index.json"]);
  assert.equal(unpackMonth(read(out, "2025-26", "2025-12.json")).size, 0, "every month with games has a file, even boxless");

  const oct = unpackMonth(read(out, "2025-26", "2025-10.json"));
  assert.deepEqual([...oct.keys()].sort(), ["401", "402"]);
  const g = oct.get("402");
  assert.deepEqual([g.home.tri, g.home.score, g.away.tri, g.away.score], ["UTA", 100, "WAS", 98]);
  assert.deepEqual(g.home.players.map((p) => p.name), ["UTAH Star", "Shared Name"], "the DNP is left out");
  const star = g.home.players[0];
  assert.deepEqual(
    [star.starter, star.mp, star.pts, star.reb, star.drb, star.orb, star.ast, star.fgm, star.fga, star.tpm, star.tpa, star.ftm, star.fta, star.plusMinus],
    [true, 36, 28, 8, 7, 1, 6, 10, 20, 3, 7, 5, 6, 9],
  );
  assert.equal(g.away.players[1].mp, 12.5, "MM:SS minutes");
  assert.equal(g.away.players[1].starter, false);
  assert.equal(read(out, "2025-26", "2025-10.json").names.filter((n) => n === "Shared Name").length, 1, "names stored once a month");
});

test("a baked season is left alone, except to retry its missing box scores", async () => {
  const out = tmp();
  const days = { 20260110: [ev("501", "2026-01-11T00:00Z", "DEN", 120, "PHX", 110), ev("502", "2026-01-11T03:00Z", "LAL", 101, "MIN", 99)] };
  await bakeSeason("2025-26", { ...espn(days, { noBox: ["502"] }), outDir: out, today: "2026-10-17" });
  assert.deepEqual(read(out, "2025-26", "index.json").noBox, ["502"]);

  const index = fs.readFileSync(path.join(out, "2025-26", "index.json"), "utf8");
  assert.match(await bakeSeason("2025-26", { ...espn(days, { noBox: ["502"] }), outDir: out, today: "2026-10-17" }), /retried 1 box scores, 0 fixed/);
  assert.equal(fs.readFileSync(path.join(out, "2025-26", "index.json"), "utf8"), index, "a fruitless retry writes nothing");

  const retry = espn(days);
  assert.match(await bakeSeason("2025-26", { getJson: retry.getJson, outDir: out, today: "2026-10-17" }), /retried 1 box scores, 1 fixed/);
  assert.ok(!retry.asked.some((u) => u.includes("scoreboard")), "no scoreboard re-read");
  assert.ok(retry.asked.every((u) => u.includes("502")));
  assert.deepEqual(read(out, "2025-26", "index.json").noBox, []);
  assert.deepEqual([...unpackMonth(read(out, "2025-26", "2026-01.json")).keys()].sort(), ["501", "502"]);

  const again = espn(days);
  assert.match(await bakeSeason("2025-26", { getJson: again.getJson, outDir: out, today: "2026-10-17" }), /already baked \(2 games\)/);
  assert.equal(again.asked.length, 0);
});

test("a finished season with a day ESPN won't answer is not written", async () => {
  const out = tmp();
  const { getJson } = espn({ 20260110: [ev("501", "2026-01-11T00:00Z", "DEN", 120, "PHX", 110)] }, { failDays: ["20260214"] });
  await assert.rejects(bakeSeason("2025-26", { getJson, outDir: out, today: "2026-10-17" }), /scoreboard 2026-02-14 failed/);
  assert.ok(!fs.existsSync(path.join(out, "2025-26", "index.json")));
});

test("the season in progress tops up through yesterday, stopping at an unsettled day", async () => {
  const out = tmp();
  const days = {
    20261021: [ev("601", "2026-10-21T23:30Z", "NY", 110, "CLE", 104)],
    20261022: [ev("602", "2026-10-22T23:30Z", "BOS", 99, "PHI", 97), ev("603", "2026-10-23T02:00Z", "LAL", 0, "GS", 0, { completed: false, state: "in" })],
    20261023: [ev("604", "2026-10-23T23:30Z", "MIA", 101, "ORL", 100)],
  };
  assert.match(await bakeSeason("2026-27", { ...espn(days), outDir: out, today: "2026-09-30" }), /not started/);

  let log = await bakeSeason("2026-27", { ...espn(days), outDir: out, today: "2026-10-24" });
  assert.match(log, /\+1 games \(1 with box scores\) through 2026-10-21; 1 total/);
  let index = read(out, "2026-27", "index.json");
  assert.equal(index.complete, false);
  assert.equal(bakedThrough(index), "2026-10-21");

  days[20261022][1] = ev("603", "2026-10-23T02:00Z", "LAL", 115, "GS", 112);
  const next = espn(days);
  log = await bakeSeason("2026-27", { getJson: next.getJson, outDir: out, today: "2026-10-25" });
  assert.match(log, /\+3 games \(3 with box scores\) through 2026-10-24; 4 total/);
  assert.ok(!next.asked.some((u) => /dates=202610(0\d|1\d|2[01])$/.test(u)), "baked days aren't asked again");
  index = read(out, "2026-27", "index.json");
  assert.deepEqual(index.games.map((g) => g.gameId), ["601", "602", "603", "604"]);
  assert.deepEqual([...unpackMonth(read(out, "2026-27", "2026-10.json")).keys()].sort(), ["601", "602", "603", "604"]);
});

test("the page reads a baked season, and asks live only past it", async (t) => {
  const out = tmp();
  const days = {
    20251022: [ev("701", "2025-10-22T23:30Z", "NY", 110, "BOS", 104)],
    20251105: [ev("702", "2025-11-05T23:30Z", "DEN", 120, "PHX", 110), ev("703", "2025-11-06T00:30Z", "MIA", 99, "ATL", 97)],
  };
  await bakeSeason("2025-26", { ...espn(days, { noBox: ["703"] }), outDir: out, today: "2026-10-17" });
  const { bakedBox, loadBoxes, seasonGames } = await import("../app/lib/baked-games.js");

  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(url);
    const m = /^\/regular-season-games\/(.+)$/.exec(url);
    const file = m && path.join(out, m[1]);
    if (file && fs.existsSync(file)) return new Response(fs.readFileSync(file), { status: 200 });
    if (url.startsWith("/api/regular-season/lines")) {
      return new Response(JSON.stringify({ games: [{ gameId: "999", home: { tri: "CLE", players: [] }, away: { tri: "DET", players: [] } }] }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });

  const liveMonths = [];
  const { games, baked } = await seasonGames("2025-26", ["202510", "202511"], async (m) => { liveMonths.push(m); return { games: [] }; });
  assert.equal(baked, true);
  assert.deepEqual(liveMonths, [], "a complete season asks nothing live");
  assert.deepEqual(games.map((g) => g.gameId), ["701", "702", "703"]);

  const progress = [];
  const boxes = await loadBoxes("2025-26", games, (p) => progress.push(p), () => false);
  assert.deepEqual(boxes.map((b) => [b.gameId, b.date]), [["701", "2025-10-22"], ["702", "2025-11-05"]]);
  assert.ok(!asked.some((u) => u.startsWith("/api/")), "no live call: 703 is known to have no box");
  assert.deepEqual(progress.at(-1), { done: 2, total: 2 });

  const box = await bakedBox("2025-26", games[1]);
  assert.deepEqual([box.gameId, box.home.tri, box.status, box.home.players[0].name], ["702", "DEN", "Final", "DEN Star"]);
  assert.equal(await bakedBox("2025-26", { gameId: "999", date: "2025-12-01" }), null);

  // A season that isn't baked: every month live, every box score live.
  const live = await seasonGames("2024-25", ["202410"], async () => ({ games: [{ gameId: "999", date: "2024-10-30" }] }));
  assert.equal(live.baked, false);
  const liveBoxes = await loadBoxes("2024-25", live.games, () => {}, () => false);
  assert.deepEqual(liveBoxes.map((b) => b.gameId), ["999"]);
  assert.ok(asked.includes("/api/regular-season/lines?ids=999"));
});

test("a game ESPN lists twice keeps the copy with the box score", async () => {
  const out = tmp();
  const days = { 20030104: [ev("230104006", "2003-01-04T17:30Z", "DAL", 102, "PHI", 83), ev("400222658", "2003-01-04T18:30Z", "DAL", 102, "PHI", 83)] };
  const log = await bakeSeason("2002-03", { ...espn(days, { noBox: ["400222658"] }), outDir: out, today: "2026-10-17" });
  assert.match(log, /\+1 games \(1 with box scores\).*1 total, 0 without/);
  const index = read(out, "2002-03", "index.json");
  assert.deepEqual(index.games.map((g) => g.gameId), ["230104006"]);
  assert.equal(index.version, BAKE_VERSION);
});

test("a season baked by an older version is rebaked from scratch", async () => {
  const out = tmp();
  const days = { 20260110: [ev("501", "2026-01-11T00:00Z", "DEN", 120, "PHX", 110)] };
  await bakeSeason("2025-26", { ...espn(days), outDir: out, today: "2026-10-17" });
  const dir = path.join(out, "2025-26");
  const old = read(out, "2025-26", "index.json");
  delete old.version;
  old.games.push({ gameId: "999", gameDateTimeUTC: "2025-12-01T00:00Z", date: "2025-12-01", home: { tri: "CHI", score: 0 }, away: { tri: "NYK", score: 0 } });
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify(old));
  fs.writeFileSync(path.join(dir, "2025-12.json"), JSON.stringify({ names: [], games: {} }));

  const again = espn(days);
  assert.match(await bakeSeason("2025-26", { getJson: again.getJson, outDir: out, today: "2026-10-17" }), /\+1 games.*complete; 1 total/);
  assert.ok(again.asked.some((u) => u.includes("scoreboard")), "read again from the start");
  assert.deepEqual(read(out, "2025-26", "index.json").games.map((g) => g.gameId), ["501"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["2026-01.json", "index.json"], "the stale month is gone");
  assert.equal(unpackMonth(read(out, "2025-26", "2026-01.json")).size, 1, "not appended twice");
});

test("a finished season reads past a stale unsettled day, and records what it skipped", async () => {
  const out = tmp();
  const days = {
    20071005: [ev("800", "2007-10-05T23:00Z", "NY", 0, "BOS", 0, { type: 1, completed: false, state: "pre" })], // never updated
    20071106: [ev("801", "2007-11-06T00:30Z", "NJ", 99, "BOS", 90), ev("802", "2007-11-06T03:00Z", "LAL", 101, "UTAH", 99, { completed: false, state: "pre" })],
    20080420: [ev("803", "2008-04-20T17:00Z", "BOS", 104, "ATL", 81, { type: 3 })],
  };
  const log = await bakeSeason("2007-08", { ...espn(days), outDir: out, today: "2026-10-17" });
  assert.match(log, /\+1 games.*complete/);
  const index = read(out, "2007-08", "index.json");
  assert.deepEqual(index.games.map((g) => g.gameId), ["801"]);
  assert.deepEqual(index.skipped.map((g) => [g.gameId, g.why, g.home, g.away]), [["802", "not final", "LAL 101", "UTA 99"]], "preseason and playoffs aren't listed");

  await assert.rejects(bakeSeason("2008-09", { ...espn({}), outDir: out, today: "2026-10-17" }), /no regular-season games/);
});

test("a box score with no minutes falls back to the CDN core, and is listed if it still has none", async () => {
  const out = tmp();
  const days = { 20140110: [ev("901", "2014-01-11T00:00Z", "MIA", 102, "CHI", 99), ev("902", "2014-01-11T01:00Z", "NO", 99, "ORL", 90)] };
  const fixed = espn(days, { noMinutes: ["901"] });
  await bakeSeason("2013-14", { getJson: fixed.getJson, outDir: out, today: "2026-10-17" });
  assert.ok(fixed.asked.some((u) => u.includes("cdn.espn.com") && u.includes("901")));
  const g = unpackMonth(read(out, "2013-14", "2014-01.json")).get("901");
  assert.equal(g.home.players[0].mp, 36, "minutes from the core");
  assert.deepEqual(read(out, "2013-14", "index.json").noMinutes, []);

  const out2 = tmp();
  await bakeSeason("2013-14", { ...espn(days, { noMinutes: ["901"], coreToo: false }), outDir: out2, today: "2026-10-17" });
  const index = read(out2, "2013-14", "index.json");
  assert.deepEqual(index.noMinutes.map((x) => x.gameId), ["901"]);
  assert.match(index.noMinutes[0].labels, /^MIN,FG,3PT/);
});

// A basketball-reference box page, trimmed: one basic table per side.
const brPage = (sides) => sides.map(([tri, rows]) => `<table class="sortable stats_table" id="box-${tri}-game-basic"><thead><tr><th>Starters</th></tr></thead><tbody>${
  rows.map((r, i) => (r === "RESERVES"
    ? `<tr class="thead"><th data-stat="player">Reserves</th></tr>`
    : `<tr ><th scope="row" class="left " data-stat="player" ><a href="/players/x/x.html">${r[0]}</a></th>${r[1] === "DNP"
      ? `<td class="center " data-stat="reason" colspan="20" >Did Not Play</td>`
      : `<td class="right " data-stat="mp" >${r[1]}</td><td data-stat="fg" >${r[2]}</td><td data-stat="fga" >${r[2] * 2}</td><td data-stat="fg3" >1</td><td data-stat="fg3a" >3</td><td data-stat="ft" >2</td><td data-stat="fta" >2</td><td data-stat="orb" >1</td><td data-stat="drb" >4</td><td data-stat="trb" >5</td><td data-stat="ast" >3</td><td data-stat="stl" >1</td><td data-stat="blk" >0</td><td data-stat="tov" >2</td><td data-stat="pf" >2</td><td data-stat="pts" >${r[2] * 2 + 3}</td><td data-stat="plus_minus" >+7</td>`}</tr>`)).join("")
}</tbody><tfoot></tfoot></table>`).join("<!-- ad -->");

test("an ESPN box with no minutes is read from basketball-reference, in ESPN's spelling", async () => {
  const out = tmp();
  process.env.BR_DELAY_MS = "0";
  const days = { 20150110: [
    ev("951", "2015-01-11T00:00Z", "BKN", 102, "CHA", 99, {}),
    ev("952", "2015-01-11T01:00Z", "NO", 99, "PHX", 90),
  ] };
  const pages = [];
  const getText = async (url) => {
    pages.push(url);
    if (!url.endsWith("201501100BRK.html")) throw new Error("HTTP 404");
    return brPage([
      ["CHO", [["Kemba Walker", "38:30", 9], ["Bench Guy", "DNP"]]],
      ["BRK", [["Brook Lopez", "30:00", 8], "RESERVES", ["Jarrett Jack", "24:00", 5]]],
    ]);
  };
  const espnStub = espn(days, { noMinutes: ["951", "952"], coreToo: false });
  const log = await bakeSeason("2014-15", { getJson: espnStub.getJson, getText, outDir: out, today: "2026-10-17" });
  assert.deepEqual(pages.filter((u) => u.includes("/boxscores/")).map((u) => u.split("/").pop()), ["201501100BRK.html", "201501100NOP.html"]);
  const index = read(out, "2014-15", "index.json");
  assert.deepEqual(index.fromBbref, ["951"]);
  assert.deepEqual(index.noMinutes.map((x) => [x.gameId, x.brTried]), [["952", true]]);
  assert.match(log, /\+2 games/);

  const g = unpackMonth(read(out, "2014-15", "2015-01.json")).get("951");
  assert.deepEqual([g.home.tri, g.home.score, g.away.tri], ["BKN", 102, "CHA"]);
  assert.deepEqual(g.home.players.map((p) => [p.name, p.starter, p.mp, p.pts, p.plusMinus]), [["Brook Lopez", true, 30, 19, 7], ["Jarrett Jack", false, 24, 13, 7]]);
  assert.deepEqual(g.away.players.map((p) => [p.name, p.mp]), [["Kemba Walker", 38.5]], "a DNP row is left out");
  assert.equal(g.away.players[0].reb, 5);

  // Tried at BR once: a later run doesn't crawl it again.
  const again = espn(days);
  pages.length = 0;
  assert.match(await bakeSeason("2014-15", { getJson: again.getJson, getText, outDir: out, today: "2026-10-17" }), /already baked/);
  assert.equal(pages.length, 0);
});

test("names fold the same across ESPN and basketball-reference", () => {
  assert.equal(normName("C.J. Miles"), normName("CJ Miles"));
  assert.equal(normName("Ömer Aşık"), normName("Omer Asik"));
  assert.equal(normName("Nikola Mirotić"), normName("Nikola Mirotic"));
  assert.equal(normName("Gary Trent Jr."), normName("Gary Trent"));
  assert.notEqual(normName("Marcus Morris"), normName("Markieff Morris"));
  assert.equal(normName("J.R. Smith"), normName("JR Smith"), "JR is a name, not a suffix");
  assert.notEqual(normName("JR Smith"), normName("Smith"));
  const spelled = new Map([["JR Smith", "JR Smith"], ["Jeffery Taylor", "Jeffery Taylor"]].map(([k, v]) => [normName(k), v]));
  const team = new Map([["CHA", new Set(["Jeffery Taylor", "Kemba Walker"])], ["NOP", new Set(["Jason Smith", "Jrue Holiday", "Jordan Smith"])]]);
  assert.equal(espnSpelling("Jeff Taylor", "CHA", spelled, team), "Jeffery Taylor");
  assert.equal(espnSpelling("J.R. Smith", "NYK", spelled, team), "JR Smith");
  assert.equal(espnSpelling("Jamal Smith", "NOP", spelled, team), "Jamal Smith", "two Smiths with the same initial: left alone");
  assert.equal(espnSpelling("Nobody Here", "CHA", spelled, team), "Nobody Here");
  assert.deepEqual(["BKN", "PHX", "CHA", "CHA", "CHA", "NOP", "NOP", "BOS"].map((t, i) => brTri(t, ["2014-15", "2014-15", "1999-00", "2013-14", "2014-15", "2012-13", "2013-14", "2014-15"][i])),
    ["BRK", "PHO", "CHH", "CHA", "CHO", "NOH", "NOP", "BOS"]);
});

// A basketball-reference schedule page, trimmed: rows of
// [box id, time, visitor, visitor pts, home, home pts, notes], "PLAYOFFS" for
// the break, or [date only] for a game not played yet.
const brSchedulePage = (rows) => `<table id="schedule"><tbody>${rows.map((r) => (r === "PLAYOFFS"
  ? `<tr class="thead"><th colspan="10">Playoffs</th></tr>`
  : `<tr ><th scope="row" data-stat="date_game" ><a href="/boxscores/index.fcgi">Some day</a></th><td data-stat="game_start_time" >${r[1]}</td><td data-stat="visitor_team_name" ><a href="/teams/${r[2]}/2000.html">V</a></td><td data-stat="visitor_pts" >${r[3]}</td><td data-stat="home_team_name" ><a href="/teams/${r[4]}/2000.html">H</a></td><td data-stat="home_pts" >${r[5]}</td><td data-stat="box_score_text" >${r[0] ? `<a href="/boxscores/${r[0]}.html">Box Score</a>` : ""}</td><td data-stat="game_remarks" >${r[6] || ""}</td></tr>`)).join("")}</tbody></table>`;

test("basketball-reference schedule rows and Eastern start times", () => {
  const rows = parseBrSchedule(brSchedulePage([
    ["200004180CHI", "8:30p", "PHI", 101, "CHI", 92],
    ["200004190DET", "7:30p", "CHH", 99, "DET", 104],
    [null, "7:30p", "BOS", "", "NYK", ""],
    "PLAYOFFS",
    ["200004230NYK", "1:00p", "TOR", 88, "NYK", 92],
  ]));
  assert.deepEqual(rows.map((r) => [r.gameId, r.date, r.away.tri, r.away.score, r.home.tri, r.home.score]), [
    ["200004180CHI", "2000-04-18", "PHI", 101, "CHI", 92],
    ["200004190DET", "2000-04-19", "CHA", 99, "DET", 104],
  ], "BR's CHH is the app's CHA; unplayed and playoff rows left out");
  assert.equal(etInstant("2000-04-18", "8:30p"), "2000-04-19T00:30Z", "EDT");
  assert.equal(etInstant("2000-01-05", "7:30 pm"), "2000-01-06T00:30Z", "EST");
  assert.equal(etInstant("2000-01-05", ""), "2000-01-05T17:00Z", "no time: noon Eastern");
});

test("a finished season adds the games only basketball-reference lists, once", async () => {
  const out = tmp();
  const days = {
    20000417: [ev("191", "2000-04-18T00:00Z", "BOS", 100, "NY", 95)],
    20000418: [ev("192", "2000-04-19T02:30Z", "LAL", 110, "SAC", 104)], // a late tip: Apr 18 local, Apr 18 ET
    20000419: [ev("193", "2000-04-19T23:30Z", "DET", 104, "CHA", 99)],
  };
  const april = brSchedulePage([
    ["200004170BOS", "7:00p", "NYK", 95, "BOS", 100],
    ["200004180LAL", "10:30p", "SAC", 104, "LAL", 110],
    ["200004180CHI", "8:30p", "PHI", 101, "CHI", 92], // only on BR
    ["200004190DET", "7:30p", "CHH", 99, "DET", 104],
    ["200004190MIA", "8:00p", "ORL", 99, "MIA", 90, "Play-In Game"],
    ["200004200ATL", "7:30p", "MIL", 99, "ATL", 90], // after ESPN's last day: never added
    "PLAYOFFS",
    ["200004220NYK", "1:00p", "TOR", 88, "NYK", 92],
  ]);
  const box = brPage([["PHI", [["Allen Iverson", "44:00", 14]]], ["CHI", [["Elton Brand", "40:00", 11]]]]);
  const stub = espn(days, { brPages: { "NBA_2000_games-april.html": april, "200004180CHI.html": box } });
  const log = await bakeSeason("1999-00", { ...stub, outDir: out, today: "2026-10-17" });
  assert.match(log, /1 from basketball-reference's schedule/);
  const index = read(out, "1999-00", "index.json");
  assert.equal(index.brChecked, true);
  assert.deepEqual(index.brAdded, ["200004180CHI"]);
  assert.deepEqual(index.fromBbref, ["200004180CHI"]);
  assert.deepEqual(index.games.map((g) => g.gameId), ["191", "200004180CHI", "192", "193"], "in tip-off order");
  const g = index.games[1];
  assert.deepEqual([g.date, g.gameDateTimeUTC, g.home.tri, g.home.score, g.away.tri, g.away.score], ["2000-04-18", "2000-04-19T00:30Z", "CHI", 92, "PHI", 101]);
  const lines = unpackMonth(read(out, "1999-00", "2000-04.json")).get("200004180CHI");
  assert.deepEqual([lines.home.players[0].name, lines.away.players[0].pts], ["Elton Brand", 31]);

  const again = espn(days, { brPages: { "NBA_2000_games-april.html": april } });
  assert.match(await bakeSeason("1999-00", { ...again, outDir: out, today: "2026-10-17" }), /already baked/);
  assert.equal(again.asked.length, 0, "the schedule is checked once");
});

test("a season whose schedule check can't be read stays unchecked, and too many gaps are refused", async () => {
  const out = tmp();
  const days = { 20000417: [ev("191", "2000-04-18T00:00Z", "BOS", 100, "NY", 95)] };
  const failing = espn(days);
  failing.getText = async () => { throw new Error("HTTP 403"); };
  await bakeSeason("1999-00", { ...failing, outDir: out, today: "2026-10-17" });
  assert.equal(read(out, "1999-00", "index.json").brChecked, false);

  const many = brSchedulePage(Array.from({ length: 41 }, (_, i) => [`2000041${String(i).padStart(2, "0")}X`.slice(0, 9) + "ATL", "7:00p", "MIL", 90, "ATL", 99]));
  const out2 = tmp();
  const log = await bakeSeason("1999-00", { ...espn(days, { brPages: { "NBA_2000_games-april.html": many } }), outDir: out2, today: "2026-10-17" });
  assert.match(log, /BR errors: schedule: 41 games not matched/);
  assert.equal(read(out2, "1999-00", "index.json").brAdded.length, 0);
});

// A basketball-reference box page with each line's minutes and points given:
// rows of [name, "MM:SS", pts], or "RESERVES".
const brMinutesPage = (sides) => sides.map(([tri, rows]) => `<table id="box-${tri}-game-basic"><tbody>${
  rows.map((r) => (r === "RESERVES"
    ? `<tr class="thead"><th>Reserves</th></tr>`
    : `<tr><th data-stat="player">${r[0]}</th><td data-stat="mp">${r[1]}</td><td data-stat="pts">${r[2]}</td></tr>`)).join("")
}</tbody></table>`).join("");

test("overlayMinutes: BR's seconds where the line agrees, ESPN's where it doesn't", () => {
  const espnLines = [
    { name: "Nikola Jokić", mp: 36, pts: 30 },
    { name: "Jeff Green", mp: 20, pts: 8 },
    { name: "Off Line", mp: 30, pts: 10 },
  ];
  const o = overlayMinutes(espnLines, [
    { name: "Nikola Jokic", mp: 35.7, pts: 30 },  // accent folded
    { name: "Jeffery Green", mp: 19.6, pts: 8 },  // last name, same initial
    { name: "Off Line", mp: 32.5, pts: 10 },      // 2.5 min apart: not the same line
    { name: "Garbage Time", mp: 0.4, pts: 0 },    // ESPN's "0 minutes"
  ]);
  assert.deepEqual(o.players.map((p) => [p.name, p.mp]), [["Nikola Jokić", 35.7], ["Jeff Green", 19.6], ["Off Line", 30], ["Garbage Time", 0.4]]);
  assert.deepEqual([o.changed, o.added], [2, 1]);
  assert.equal(espnLines[0].mp, 36, "the ESPN lines aren't changed in place");

  // Points disagree: kept. A BR line nobody matched while an ESPN line is
  // still unaccounted for is a spelling miss, not a new player: not added.
  const p = overlayMinutes([{ name: "A Player", mp: 30, pts: 12 }, { name: "Odd Spelling", mp: 10, pts: 2 }],
    [{ name: "A Player", mp: 30.2, pts: 14 }, { name: "Different Person", mp: 10.1, pts: 2 }]);
  assert.deepEqual(p.players.map((x) => [x.name, x.mp]), [["A Player", 30], ["Odd Spelling", 10]]);
  assert.deepEqual([p.changed, p.added], [0, 0]);
});

test("overlayMinutes: a whole-game BR side with every ESPN line found takes BR's minutes", () => {
  // HOU at SAS, 2026-10-23: ESPN's Spurs minutes add up to 240:32, several
  // lines more than a minute off BR's.
  const espnSas = [
    ["Victor Wembanyama", 32.12, 25], ["De'Aaron Fox", 34, 19], ["Devin Vassell", 36, 10], ["Stephon Castle", 33.08, 15],
    ["Dylan Harper", 36, 20], ["Harrison Barnes", 5.1, 0], ["Keldon Johnson", 19.35, 8], ["Julian Champagnie", 25, 6],
    ["Carter Bryant", 4, 0], ["Luke Kornet", 15.88, 7],
  ].map(([name, mp, pts]) => ({ name, mp, pts }));
  const mmss = (s) => { const [m, x] = s.split(":").map(Number); return m + x / 60; };
  const brSas = [
    ["Dylan Harper", "33:54", 20], ["Devin Vassell", "33:33", 10], ["Stephon Castle", "33:05", 15], ["De'Aaron Fox", "32:24", 19],
    ["Victor Wembanyama", "32:07", 25], ["Julian Champagnie", "28:29", 6], ["Keldon Johnson", "19:21", 8], ["Luke Kornet", "15:53", 7],
    ["Carter Bryant", "6:08", 0], ["Harrison Barnes", "5:06", 0],
  ].map(([name, mp, pts]) => ({ name, mp: mmss(mp), pts }));
  assert.ok(fullGame(brSas) && !fullGame(espnSas));
  const o = overlayMinutes(espnSas, brSas);
  assert.ok(fullGame(o.players));
  assert.deepEqual(o.players.filter((p) => ["De'Aaron Fox", "Julian Champagnie"].includes(p.name)).map((p) => p.mp), [32.4, 28.48]);

  // MEM at SAC, 2026-10-25: a basket moved from Boozer to Coward after
  // ESPN's box was read. Same minutes, points kept as ESPN's.
  const m = overlayMinutes(
    [{ name: "Cedric Coward", mp: 32, pts: 15 }, { name: "Cameron Boozer", mp: 31, pts: 16 }, { name: "GG Jackson", mp: 10, pts: 1 }, { name: "Rest", mp: 167, pts: 91 }],
    [{ name: "Cedric Coward", mp: mmss("32:08"), pts: 17 }, { name: "Cameron Boozer", mp: mmss("31:27"), pts: 14 }, { name: "GG Jackson II", mp: mmss("10:11"), pts: 1 }, { name: "Rest", mp: mmss("166:14"), pts: 91 }]);
  assert.deepEqual(m.players.map((p) => [p.mp, p.pts]), [[32.13, 15], [31.45, 16], [10.18, 1], [166.23, 91]]);

  // An ESPN line BR has nobody for: the guard stays, even on a whole game.
  const g = overlayMinutes(
    [{ name: "A Player", mp: 200, pts: 90 }, { name: "Off Line", mp: 30, pts: 10 }, { name: "Unknown", mp: 10, pts: 2 }],
    [{ name: "A Player", mp: 200, pts: 90 }, { name: "Off Line", mp: 32.5, pts: 10 }, { name: "Somebody Else", mp: 7.5, pts: 2 }]);
  assert.deepEqual(g.players.map((p) => p.mp), [200, 30, 10]);
});

test("refineMinutes asks BR again, once, for games an older rule left short of a whole game", async () => {
  const out = tmp();
  process.env.BR_DELAY_MS = "0";
  const days = { 20261021: [ev("701", "2026-10-21T23:30Z", "BOS", 110, "MIA", 104)] };
  await bakeSeason("2026-27", { ...espn(days), outDir: out, today: "2026-10-22" });
  const indexFile = path.join(out, "2026-27", "index.json");
  // Done under rule 1, with ESPN's minutes (well short of 240) left in place.
  const idx = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  fs.writeFileSync(indexFile, JSON.stringify({ ...idx, brMinutes: ["701"] }));
  const pages = [];
  const getText = async (url) => { pages.push(url.split("/").pop()); throw new Error("HTTP 404"); };
  await refineMinutes("2026-27", { getText, outDir: out, budget: 5 });
  assert.deepEqual(pages, ["202610210BOS.html"]);
  const after = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  assert.equal(after.brMinutesRule, BR_MINUTES_RULE);
  assert.deepEqual(after.brMinutes, []);
  // Under the new rule it's an ordinary miss: retried, not re-checked.
  assert.equal(after.brMinutesMiss["701"], 1);
});

test("refineMinutes lays BR's minutes over a baked season, once per game, and a top-up keeps them", async () => {
  const out = tmp();
  process.env.BR_DELAY_MS = "0";
  const days = {
    20261021: [ev("701", "2026-10-21T23:30Z", "BOS", 110, "MIA", 104)],
    20261022: [ev("702", "2026-10-22T23:30Z", "CLE", 99, "ORL", 97)],
  };
  await bakeSeason("2026-27", { ...espn(days), outDir: out, today: "2026-10-23" });

  const pages = [];
  const getText = async (url) => {
    pages.push(url.split("/").pop());
    if (url.endsWith("202610210BOS.html")) {
      return brMinutesPage([
        ["MIA", [["MIA Star", "36:20", 28], "RESERVES", ["Shared Name", "12:30", 4], ["Deep Bench", "0:24", 0]]],
        ["BOS", [["BOS Star", "35:42", 28], "RESERVES", ["Shared Name", "12:30", 4]]],
      ]);
    }
    throw new Error("HTTP 404"); // 702 isn't posted yet
  };
  const r = await refineMinutes("2026-27", { getText, outDir: out, budget: 5 });
  assert.equal(r.used, 2);
  assert.match(r.line, /for 1 games \(2 lines changed, 1 added\); 1 not on BR yet/);
  assert.deepEqual(pages, ["202610220CLE.html", "202610210BOS.html"], "newest game first");

  const g = unpackMonth(read(out, "2026-27", "2026-10.json")).get("701");
  assert.deepEqual(g.home.players.map((p) => [p.name, p.mp]), [["BOS Star", 35.7], ["Shared Name", 12.5]]);
  assert.deepEqual(g.away.players.map((p) => [p.name, p.mp, p.starter]), [["MIA Star", 36.33, true], ["Shared Name", 12.5, false], ["Deep Bench", 0.4, false]]);
  let index = read(out, "2026-27", "index.json");
  assert.deepEqual(index.brMinutes, ["701"]);
  assert.deepEqual(index.brMinutesMiss, { 702: 1 });

  // The next night's top-up keeps the refined lines and the bookkeeping.
  days[20261023] = [ev("703", "2026-10-23T23:30Z", "NY", 101, "PHI", 100)];
  await bakeSeason("2026-27", { ...espn(days), outDir: out, today: "2026-10-24" });
  index = read(out, "2026-27", "index.json");
  assert.deepEqual(index.brMinutes, ["701"]);
  assert.deepEqual(index.brMinutesMiss, { 702: 1 });
  assert.equal(unpackMonth(read(out, "2026-27", "2026-10.json")).get("701").home.players[0].mp, 35.7);

  // Done games aren't asked again; a missing page is given up after a few tries.
  for (let i = 0; i < BR_MINUTES_TRIES + 1; i++) await refineMinutes("2026-27", { getText, outDir: out, budget: 5 });
  assert.equal(pages.filter((x) => x === "202610210BOS.html").length, 1);
  assert.equal(pages.filter((x) => x === "202610220CLE.html").length, BR_MINUTES_TRIES);
  assert.equal(read(out, "2026-27", "index.json").brMinutesMiss[702], BR_MINUTES_TRIES);

  // No budget, no pages.
  pages.length = 0;
  assert.equal((await refineMinutes("2026-27", { getText, outDir: out, budget: 0 })).used, 0);
  assert.equal(pages.length, 0);
});
