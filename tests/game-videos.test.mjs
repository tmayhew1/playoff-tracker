// The NBA's YouTube videos, put to games and players (app/lib/game-videos.js)
// and read off the YouTube Data API (app/api/_lib/nba-videos.js). Titles are
// the channel's own, from 31 December 2026.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { gameVideo, playerVideos, shortTitle, titleDate } from "../app/lib/game-videos.js";
import { videosOn } from "../app/api/_lib/nba-videos.js";

const D = " | December 31, 2026";
const TITLES = [
  `EXTENDED: HEAT at THUNDER | FULL GAME HIGHLIGHTS${D}`,
  `HEAT at THUNDER | FULL GAME HIGHLIGHTS${D}`,
  `KNICKS at SUNS | FULL GAME HIGHLIGHTS${D}`,
  `Final 5:35 INSANE ENDING Heat at Thunder${D}`,
  `Luka Dončić (36 PTS) & Austin Reaves (33 PTS) LIGHT UP THE SCOREBOARD${D}`,
  `Donovan Mitchell WENT OFF for 42 PTS vs Clippers${D}`,
  `NBA's Nightly Recap${D}`,
  "MAGIC at PISTONS | FULL GAME HIGHLIGHTS | January 1, 2027",
  "Anthony Davis's FULL Warriors Introductory Press Conference",
];
const videos = TITLES.map((title, i) => ({ id: `video-id-${String(i).padStart(2, "0")}`, title }));

test("a title gives its game's date", () => {
  assert.equal(titleDate(TITLES[0]), "2026-12-31");
  assert.equal(titleDate(TITLES[7]), "2027-01-01");
  assert.equal(titleDate(TITLES[8]), null);
  assert.equal(shortTitle(TITLES[5]), "Donovan Mitchell WENT OFF for 42 PTS vs Clippers");
});

test("a game gets its own full highlights, the standard cut first", () => {
  assert.equal(gameVideo(videos, "MIA", "OKC"), videos[1]);
  assert.equal(gameVideo([videos[0]], "MIA", "OKC"), videos[0]);
  assert.equal(gameVideo(videos, "NYK", "PHX"), videos[2]);
  assert.equal(gameVideo(videos, "PHX", "NYK"), null);
  for (const t of ["TRAIL BLAZERS", "BLAZERS"]) assert.ok(gameVideo([{ title: `${t} at 76ERS | FULL GAME HIGHLIGHTS${D}` }], "POR", "PHI"), t);
});

test("a player gets the videos that name him in full", () => {
  assert.deepEqual(playerVideos(videos, "Luka Doncic"), [videos[4]]);
  assert.deepEqual(playerVideos(videos, "Austin Reaves"), [videos[4]]);
  assert.deepEqual(playerVideos(videos, "Davion Mitchell"), []);
});

// The API's two answers, in the shapes its reference documents.
const withApi = async (answer, fn) => {
  const { fetch } = globalThis, key = process.env.YOUTUBE_API_KEY, asked = [];
  process.env.YOUTUBE_API_KEY = "test-key";
  globalThis.fetch = async (url, init) => { asked.push({ url: new URL(url), init }); return Response.json(answer(new URL(url))); };
  try { return [await fn(), asked]; } finally {
    globalThis.fetch = fetch;
    if (key === undefined) delete process.env.YOUTUBE_API_KEY; else process.env.YOUTUBE_API_KEY = key;
  }
};

test("recent dates come off the uploads, paged until past the date", async () => {
  const item = (v, publishedAt) => ({ snippet: { title: v.title, publishedAt, resourceId: { videoId: v.id } } });
  const [got, asked] = await withApi(
    (u) => (u.searchParams.get("pageToken")
      ? { items: [item(videos[1], "2027-01-01T05:00:00Z"), item(videos[6], "2026-12-31T08:00:00Z")], nextPageToken: "p3" }
      : { items: [item(videos[7], "2027-01-02T03:00:00Z"), item(videos[8], "2027-01-01T20:00:00Z")], nextPageToken: "p2" }),
    () => videosOn("2026-12-31", Date.parse("2027-01-02T05:00:00Z")),
  );
  assert.deepEqual(got.map((v) => v.id), [videos[1].id, videos[6].id]);
  assert.deepEqual(asked.map((a) => a.url.pathname), ["/youtube/v3/playlistItems", "/youtube/v3/playlistItems"]);
  assert.ok(asked.every((a) => !a.url.href.includes("test-key") && a.init.headers["X-Goog-Api-Key"] === "test-key"));
});

test("older dates take one search, its titles unescaped", async () => {
  const [got, asked] = await withApi(
    () => ({ items: [{ id: { videoId: videos[4].id }, snippet: { title: TITLES[4].replace("&", "&amp;"), publishedAt: "2027-01-01T06:00:00Z" } }] }),
    () => videosOn("2026-12-31", Date.parse("2027-02-01T00:00:00Z")),
  );
  assert.deepEqual(got, [videos[4]]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url.pathname, "/youtube/v3/search");
});

test("without a key there are no videos, and nothing is asked", async () => {
  const key = process.env.YOUTUBE_API_KEY;
  delete process.env.YOUTUBE_API_KEY;
  assert.deepEqual(await videosOn("2026-12-31"), []);
  if (key !== undefined) process.env.YOUTUBE_API_KEY = key;
});

test("a refusal carries YouTube's reason", async () => {
  const { fetch } = globalThis, key = process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_API_KEY = "test-key";
  globalThis.fetch = async () => Response.json({ error: { code: 403, errors: [{ reason: "quotaExceeded" }] } }, { status: 403 });
  try {
    await assert.rejects(videosOn("2026-12-31"), /^Error: youtube 403 quotaExceeded$/);
  } finally {
    globalThis.fetch = fetch;
    if (key === undefined) delete process.env.YOUTUBE_API_KEY; else process.env.YOUTUBE_API_KEY = key;
  }
});
