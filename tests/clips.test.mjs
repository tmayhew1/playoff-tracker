// A game's ESPN clips, put to the player each shows (app/api/_lib/clips.js).
// Headlines are ESPN's own, from December 2026.
//
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { clipPlayer, parseClips } from "../app/api/_lib/clips.js";

const BOX = ["Victor Wembanyama", "Karl-Anthony Towns", "Jalen Brunson", "OG Anunoby", "Giannis Antetokounmpo", "Luka Dončić",
  "Jalen Johnson", "Keldon Johnson", "Kelly Oubre Jr.", "P.J. Washington", "Day'Ron Sharpe", "Nickeil Alexander-Walker", "Orlando Robinson"];

test("a clip belongs to the player its headline opens with", () => {
  for (const [headline, player] of [
    ["Victor Wembanyama denies KAT inside the paint", "Victor Wembanyama"],
    ["KAT throws it down over Wemby for the Knicks", "Karl-Anthony Towns"],
    ["Wemby's and-1 trey fouls KAT out of the game", "Victor Wembanyama"],
    ["Jalen Brunson splashes a jumper over Wemby", "Jalen Brunson"],
    ["Giannis makes a circus shot for an and-1 bucket", "Giannis Antetokounmpo"],
    ["Luka Doncic gets the basket plus the foul", "Luka Dončić"],
    ["Kelly Oubre Jr. gets the and-1 to fall", "Kelly Oubre Jr."],
    ["PJ Washington buries a three", "P.J. Washington"],
    ["Day'Ron Sharpe gets the and-1 to fall", "Day'Ron Sharpe"],
    ["Alexander-Walker fights off defender for and-1", "Nickeil Alexander-Walker"],
  ]) assert.equal(clipPlayer(headline, BOX), player, headline);
});

test("a clip no one player clearly opens is no one's", () => {
  for (const headline of [
    "San Antonio Spurs vs New York Knicks: Game Highlights",
    "Orlando Magic close the half on a run", // not Orlando Robinson
    "Johnson skies for big jam", // two Johnsons
    "Jalen elevates for slam", // two Jalens
    "Victor Oladipo drills a three", // not in the box
    "SGA hits the step-back", // not in the box
    "Late steal by OG Anunoby",
  ]) assert.equal(clipPlayer(headline, BOX), null, headline);
});

test("only live ESPN pages come through", () => {
  const video = (id, extra = {}) => ({ id, headline: "Jalen Brunson hits a jumper", duration: 17,
    links: { web: { href: `https://www.espn.com/video/clip/_/id/${id}/x` } }, timeRestrictions: { expirationDate: "2027-07-31T04:00:00Z" }, ...extra });
  const summary = {
    boxscore: { players: [{ statistics: [{ athletes: [{ athlete: { displayName: "Jalen Brunson" } }] }] }] },
    videos: [video(1), video(2, { links: {} }), video(3, { links: { web: { href: "https://example.com/" } } }), video(4, { timeRestrictions: { expirationDate: "2026-07-31T04:00:00Z" } })],
  };
  assert.deepEqual(parseClips(summary, Date.parse("2027-01-02")), [
    { id: "1", player: "Jalen Brunson", title: "Jalen Brunson hits a jumper", seconds: 17, url: "https://www.espn.com/video/clip/_/id/1/x" },
  ]);
  assert.deepEqual(parseClips({}), []);
});
