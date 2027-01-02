# CLAUDE.md — Value Added Tracker

Read this before changing anything. It says what the app is for, so that a
small change made today does not drift away from that.

## The goal

This app exists to answer one question, for any NBA player, season, game or
playoff run:

> How many **points** did this player add above what the league would have
> produced in the same minutes and shot attempts?

That number is **Value Added (VA)**. The app should make VA easy to read,
easy to check and easy to argue with. A basketball fan on a phone should be
able to open a player, see the VA, and see exactly which of the ten box-score
categories it came from.

**Who it's for:** Trey, his friends, and the average basketball fan. Not
statisticians, not front offices.

**What it should become:** the sports section of a newspaper for the NBA. A
place you open to get context on the league: who played well last night, how
this season compares, where a player ranks all-time. Settling "who was
actually better" is part of that, but the main job is context. An old
newspaper sports page is a fair guide to tone and style: dense, readable
tables, short plain headlines, numbers that speak for themselves.

Every change should make VA more correct, more legible, or easier to reach
on a phone, or give the fan more context on the league. If a change does none
of those, question whether it belongs.

## The VA philosophy (do not quietly change these)

These are deliberate positions. A change that weakens one is a change to the
product, not a refactor, and needs Trey's explicit sign-off. **Always ask
before changing the VA formula itself, however small** (a price, a baseline, a
blend weight).

1. **Someone has to score the points. Usage is not free.** Scoring volume is
   real value. A player who takes on a big scoring load at league efficiency
   has done something a low-usage player has not. Base VA pays volume and
   efficiency as separate terms and never nets them. The USG-ADJ toggle is an
   alternate lens (volume at half face value), not the default and not a
   correction.
2. **Points are the only unit.** Every category is
   (player rate − league rate) × opportunity × price in points. No opaque
   composite, no fitted weights where a derived price exists.
3. **The counterfactual is the minute.** Compare against what the league
   produces in the same minutes, not per game and not by position.
4. **"Typical" and "value" are measured differently.** Baselines are
   minutes-weighted medians. Prices (points per possession, etc.) are league
   aggregates. Don't swap one for the other.
5. **Every season is scored against its own league.** Playoff runs use the
   blended playoff baseline for their own season (spec §4.8).
6. **The ten categories sum to the headline exactly**, on every surface. If two
   views disagree about the same number, that is a bug.
7. **Absence is not zero.** Where a source has no data (shot zones and
   on-court defense before 1996-97), withhold the feature. Never let a
   missing measurement read as below average.

The full math lives in `docs/value-added-spec.md` (rendered:
`docs/value-added-spec.html`). The authoritative code is `app/scoring.js`
(client) and `scripts/R/scrape_common.R` (bake). Those two must stay
line-for-line equivalent. Any formula change updates both, the spec, and the
pinned values in `tests/scoring.test.mjs`, in the same PR, with the reason
in the commit body.

## Data sources

- **Basketball-Reference** (and Sports-Reference CBB for college): season
  totals, playoff logs, league baselines, shooting splits, positions, awards,
  draft. Scraped by the R scripts in `scripts/R/`, throttled, with row-count
  and plausibility checks that fail loudly rather than write a bad season.
- **ESPN** (`site.api.espn.com`, `cdn.espn.com`): live scores, box scores and
  games final since the last bake. Also links to this season's highlight clips
  (`app/api/clips/`), which play on ESPN, never in the app.
- **YouTube** (Data API, `YOUTUBE_API_KEY`): the NBA channel's videos of this
  season's games (`app/api/videos/`), played in YouTube's own player.
- **NBA.com / NBA CDN**: live feed, on-court data for the D Rating.
- **Minutes**: ESPN reports whole minutes. Basketball-Reference's MM:SS
  replaces them once available, because VA is priced per minute.

Data is baked to versioned JSON in `app/data/` by GitHub Actions
(`.github/workflows/`), not fetched live, so every published number can be
traced back to its source. Bake commits use `[skip ci]`. Don't hand-edit
baked JSON; fix the bake script and re-run it.

## How the app should feel

- **Mobile first.** Most use is on a phone. Check every UI change at a phone
  width (about 400px, e.g. 402px) as well as desktop. Nothing should overflow,
  shift on toggle, or need a hover to be understood.
- **Plain words on screen.** Display text is for a basketball fan, not a
  statistician. No jargon, no symbols, no middot run-ons. Say what the number
  is, who it ranks against, and what you can tap, in that order. A good
  example:
  `Per-game value added on defense among combined (reg. seas + playoffs) seasons with 16+ G • tap a player for more`
  Keep captions short; `docs/caption-inventory.md` explains why.
- **Say who qualifies.** Any ranking or percentile names its pool and its
  minimum (games, minutes or attempts), and ranks only qualified seasons.
  Shooting percentiles rank among qualified shooters only. A search may show
  an unqualified player, but must not rank them against the qualified field.
- **Every control governs what it says it governs.** See
  `docs/toggle-display-audit.md`: Per 36 / Per G changes raw box-score
  rates; /G changes value added. Don't let a toggle drive half a card.
- **Same number, same value, everywhere.** Round only for display, from
  unrounded counts (`docs/standards-audit.md` N1).

## How to work in this repo

- One behavioral change per PR. Put the why in the commit body.
- Before pushing, run what CI runs:
  ```
  npm run lint
  npm test
  npm run legacy:verify
  npm run build
  ```
  Don't skip or weaken a test to get green. If a pinned value changes on
  purpose, update the pin and say why.
- For UI work, load the change at a phone width in a browser before calling
  it done, and say what you checked.
- The Info tab (`app/components/info-view.js`) tells fans the goal and the
  VA beliefs above in plain words. When this file's goal, beliefs, sources
  or non-goals change, update the Info tab to match, and the other way round.
- The audits in `docs/` (standards, toggles, captions) are the record of past
  decisions. Check them before redoing something they already settled, and
  mark items FIXED when you fix them.

## Fun on the side

Some features are for fun and should stay clearly fun: award odds (to compare
with real-life odds), the playoff draft, projections. They use VA but never
change it.

**A direction Trey likes (not built yet):** player "stocks". A fan buys a
player's context card at a moment ("I was there when he had 40 against X"),
keeps it in an account, and its value rises or falls with the player's VA
relative to when it was bought. Friends could bet against each other on
players. **Fake money only, always.** Don't start building this without
Trey asking, but don't make choices that would rule it out (for example,
context cards should stay shareable and reproducible for a given moment).

## Non-goals

- No real money, ever. No sportsbook lines, no real-money betting, fantasy
  or DFS features.
- Not a home for other people's all-in-one metrics (PER, BPM, Win Shares,
  RAPTOR, etc.). They can be cited for context, never blended into VA.
- No team-relative or position-relative baselines. VA stays team-independent
  so identical production always scores identically.
- No fitted or "tuned" weights to make a list look right. If a result looks
  wrong, find the modelling reason or leave it.
- No live fetches where a bake would do. Reproducibility comes first.
