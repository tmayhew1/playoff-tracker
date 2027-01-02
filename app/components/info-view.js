"use client";

import { useState, useEffect } from "react";
import { LGA, VOLUME_CREDIT, USG_FTA_W } from "../scoring";
import { fmtNum, timeAgo } from "../lib/format";
import { buildScoped } from "../lib/fetch-cache";


// The Info tab: what the app is for and what Value Added believes, written for
// a basketball fan rather than a statistician. Its content follows CLAUDE.md
// (the goal, the VA philosophy, the data sources and the non-goals); when one
// changes, change the other with it. The formula lines are read from the
// current season's baselines, never typed in, so a rebake can't leave them
// behind the code in app/scoring.js.


function Section({ kicker, title, children }) {
  return (
    <section className="p-3 bg-white border border-stone-300 text-sm text-stone-700 leading-relaxed">
      {kicker && <div className="text-[9px] uppercase tracking-widest text-stone-400 mb-0.5">{kicker}</div>}
      <h2 className="headline text-stone-900 mb-2">{title}</h2>
      {children}
    </section>
  );
}

function Group({ title, items }) {
  return (
    <div className="mb-3">
      <div className="text-[9px] uppercase tracking-widest text-stone-400 mb-1">{title}</div>
      {items.map((it) => (
        <div key={it.label} className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 py-1 border-b border-stone-100">
          <span className="text-xs font-semibold text-stone-700">{it.label}</span>
          <span className="font-serif text-[11px] tabular-nums text-stone-500">{it.f}</span>
        </div>
      ))}
    </div>
  );
}

// A tab's columns, one plain line each. The tabs themselves carry only a
// short caption and point here, so the table keeps the room.
function ColumnGuide({ title, items }) {
  return (
    <div className="mb-3 last:mb-0">
      <div className="text-[9px] uppercase tracking-widest text-stone-400 mb-1">{title}</div>
      <dl className="text-xs">
        {items.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-2 py-1 border-b border-stone-100 last:border-b-0">
            <dt className="font-semibold text-stone-900 tracking-wider text-[10px] pt-px">{k}</dt>
            <dd className="text-stone-600">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Belief({ title, children }) {
  return (
    <li className="py-1.5 border-b border-stone-100 last:border-b-0">
      <span className="font-semibold text-stone-900">{title}</span> {children}
    </li>
  );
}

export function InfoView() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    let cancelled = false;
    fetch(buildScoped("/api/data-status"))
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d) setStatus(d); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const refreshed = status?.lastRefresh ? new Date(status.lastRefresh) : null;

  const fmt = (v, d = 3) => fmtNum(v ?? 0, d);
  const SCORING = [
    { label: "Scoring volume", f: `( PTS/min − ${fmt(LGA.laPTSperM)} ) × min` },
    { label: "3-pt shooting", f: `3 × ( 3PM/3PA − ${fmt(LGA.la3P)} ) × 3PA` },
    { label: "2-pt shooting", f: `2 × ( 2PM/2PA − ${fmt(LGA.la2P)} ) × 2PA` },
    { label: "Free throws", f: `( FTM/FTA − ${fmt(LGA.laFT)} ) × FTA` },
  ];
  const PLAYDEF = [
    { label: "Assists", f: `( AST/min − ${fmt(LGA.laASTperM)} ) × min × ${fmt(LGA.laFGPTSperMake * (1 - LGA.laFG))}` },
    { label: "Steals", f: `( STL/min − ${fmt(LGA.laSTLperM)} ) × min × ${fmt(LGA.laPTSperPoss)}` },
    { label: "Blocks", f: `( BLK/min − ${fmt(LGA.laBLKperM)} ) × min × ${fmt(LGA.laPTSperPoss * LGA.laDRBrate)}` },
    { label: "Turnovers", f: `−( TOV/min − ${fmt(LGA.laTOVperM)} ) × min × ${fmt(LGA.laPTSperPoss)}` },
  ];
  const REB = [
    { label: "Def. rebounds", f: `γ × ( DRB/min − ${fmt(LGA.laDRBperM)} ) × min × ${fmt(LGA.laPTSperPoss * LGA.laORBrate)}` },
    { label: "Off. rebounds", f: `γ × ( ORB/min − ${fmt(LGA.laORBperM)} ) × min × ${fmt(LGA.laPTSperPoss * LGA.laDRBrate)}` },
  ];

  return (
    <div className="space-y-5">
      <header className="text-center border-y-2 border-stone-900 py-2">
        <div className="font-serif text-2xl font-bold text-stone-900 leading-tight">How it works</div>
        <div className="text-[10px] uppercase tracking-widest text-stone-500 mt-1">
          {refreshed
            ? <>Updated {timeAgo(status.lastRefresh)}, covering {status.earliestSeason} to {status.latestSeason}</>
            : status ? "Every NBA season since 1979-80" : "Checking for the latest games…"}
        </div>
      </header>

      <Section title="The sports page for the NBA">
        <p className="mb-2">Open it to see who played well last night, how this season stacks up, and where a player ranks all-time. Every number on it comes back to one question:</p>
        <p className="mb-2 px-3 py-2 bg-stone-50 border-l-2 border-amber-700 text-stone-900">
          How many points did this player add, above what a typical NBA player would have produced in the same minutes and shots?
        </p>
        <p>That number is <span className="font-semibold">Value Added</span>, or VA. A player at +5 per game added five points a night. A player below zero cost his team points compared to a typical player. Tap any player to see which of the ten box-score categories his number came from.</p>
      </Section>

      <Section kicker="The thinking" title="What Value Added believes">
        <ul className="list-none">
          <Belief title="Someone has to score the points.">
            Taking on a big scoring load is real value, even at an ordinary shooting percentage. VA pays a player for how much he scores and, separately, for how well he shoots. A low-volume player with a great percentage gets credit for efficiency, but not for volume he never carried.
          </Belief>
          <Belief title="Everything is in points.">
            Steals, assists, rebounds and turnovers are all converted to the points they are worth, so the ten categories add up to one number you can check by hand.
          </Belief>
          <Belief title="Compare by the minute.">
            A player is measured against what the league produces in the minutes he actually played. Not per game, and not against his position.
          </Belief>
          <Belief title="Every season against its own league.">
            A 1987 season is graded against 1987, and a playoff run against its own year. That is what makes eras comparable.
          </Belief>
          <Belief title="No data is not bad data.">
            Where the records don&apos;t exist, like shot locations before 1996-97, the feature is left out rather than counted as zero.
          </Belief>
        </ul>
      </Section>

      <Section kicker="Check our work" title="The formula">
        <p className="mb-3">Every category has the same shape. These are this season&apos;s league numbers:</p>
        <div className="font-serif p-2 mb-3 bg-stone-50 border border-stone-200 text-center text-xs text-stone-700">
          ( player rate − <span className="text-amber-700 font-semibold">league rate</span> ) × opportunity × points it&apos;s worth
        </div>
        <Group title="Scoring" items={SCORING} />
        <Group title="Playmaking &amp; defense" items={PLAYDEF} />
        <Group title="Rebounding" items={REB} />
        <p className="text-xs text-stone-500 mb-2">
          The league rate is the <span className="font-semibold">typical minute</span> of NBA basketball: half of all minutes are played above it and half below, so a few stars can&apos;t drag it up.
          {" "}<span className="font-semibold">γ</span> rewards a rebounder by how much of the glass he covers: the more boards he grabs, the more his team would miss him, so each one is worth more.
        </p>
        <p className="text-xs text-stone-500">
          <span className="font-semibold">USG-adjusted</span> is a second way to read the scoring line. Turn it on in Advanced settings, the sliders button on either Explore board. It still pays for scoring volume, but at {VOLUME_CREDIT}× instead of full value. The standard view pays it in full, because someone has to score the points.
        </p>
      </Section>

      <Section kicker="Beyond the box score" title="Defense, shot zones and legacy">
        <p className="mb-2"><span className="font-semibold">VA+</span> adds a defensive rating: a player&apos;s box-score defense, updated by how many points opponents actually scored with him on the floor (1996-97 onward). The more he plays, the more the real results count. Turn it on with Add defense in Advanced settings.</p>
        <p className="mb-2"><span className="font-semibold">Shot Zones</span> splits 2-point shooting into four distances, so a finisher at the rim and a mid-range shooter each get credit for their own skill.</p>
        <p><span className="font-semibold">Legacy</span> weighs every game by how much it mattered for a title, so a Finals game counts for more than a game in March.</p>
      </Section>

      <Section kicker="Column guide" title="Reading the Usage and D Rating tabs">
        <p className="mb-2 text-xs text-stone-500">The Usage tab asks how a player&apos;s scoring-volume VA would move if volume were priced another way. Each season gets its own line for how many points a minute players usually score at a given shot volume (shot volume = FGA + {USG_FTA_W} × FTA). Playoff rows use the regular-season line.</p>
        <ColumnGuide title="Usage" items={[
          ["PTS/M", "Points per minute."],
          ["PRED", "Points per minute that season's line expects at this player's shot volume."],
          ["VA", "Scoring volume as VA counts it today, against the typical minute."],
          ["USG", "The same, measured against Pred instead."],
          ["CAP", "The same, against whichever is lower, Pred or the typical minute. It can never lower a player."],
          ["EFF", "Points above the going rate on the shots and free throws he used."],
          ["VOL", "Credit for carrying more, or less, of the scoring load than a typical minute. Eff + Vol = VA."],
          ["λ", `Eff plus Vol at the slider's rate. At 1 it is plain VA; ${VOLUME_CREDIT} is what USG-adjusted uses.`],
          ["Δ", "The chosen option minus VA: how much it would change his total VA. The other nine categories don't move."],
        ]} />
        <p className="mb-2 mt-3 text-xs text-stone-500">The D Rating tab ranks every player-season by defensive value added per game. Each player&apos;s rating starts from a box-score estimate and is updated by the points opponents actually scored with him on the floor, measured against that season&apos;s league line.</p>
        <ColumnGuide title="D Rating" items={[
          ["DRTG", "His defensive rating: points allowed per 100 possessions. Lower is better."],
          ["TEAM", "His team's defense over the season, weighted by how much of the season he was there for. A traded player gets his teams mixed by his games with each."],
          ["IND", "Points per game he saved compared with his own team's defense."],
          ["TM+", "His share of his team's edge over the league line, set by his steal and block rate."],
          ["D/G", "Defensive value added per game. IND + TM+ = D/G."],
          ["–", "No team defense on record to measure him against."],
        ]} />
      </Section>

      <Section kicker="Reading the boards" title="Who makes the list">
        <p className="mb-2">Every ranking says who it ranks against and the minimum to qualify, like <span className="italic">seasons with 16+ games</span>. Shooting ranks only count players with enough attempts. You can still search for anyone, but a short stint is never ranked against full seasons.</p>
        <p><span className="font-semibold">Per 36 / Per G</span> changes the raw stats. <span className="font-semibold">/G</span> changes value added between per game and season total.</p>
      </Section>

      <Section kicker="Just for fun" title="The draft and the odds">
        <p className="mb-2">The app started as a scorekeeper for a playoff draft between Trey and Spencer: each drafts eight teams, a series win banks 1, 2, 4 or 8 points by round, and an upset adds the seed difference. Spencer won 2025-26, 36-9.</p>
        <p>Award odds and projections are here to compare with the real thing. They use VA, but never change it. Everything here is for bragging rights only. No real money, ever.</p>
      </Section>

      <section className="p-3 bg-white border border-stone-300 text-[10px] text-stone-400 leading-relaxed">
        <h2 className="headline text-stone-900 mb-2">Where the numbers come from</h2>
        <p className="mb-1">Season, playoff and historical stats come from basketball-reference.com, college from sports-reference.com. Live scores and tonight&apos;s box scores come from ESPN and NBA.com, and clip links open on ESPN. Game videos are the NBA&apos;s own, found with YouTube API Services and played by YouTube, under <a className="underline" href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube&apos;s terms</a> and <a className="underline" href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google&apos;s privacy policy</a>. Once basketball-reference posts a game, its exact minutes replace ESPN&apos;s rounded ones, because VA is measured by the minute.</p>
        <p className="mb-1">Every morning a scheduled job saves the latest numbers into the app, so every figure can be traced back to its source. Box-score VA reaches back to 1979-80; shot zones and on-court defense start in 1996-97.</p>
        {status && (
          <p>
            Last refreshed {refreshed ? refreshed.toLocaleString() : "—"}.
            {" "}{status.seasonsBaked} season{status.seasonsBaked === 1 ? "" : "s"} stored{status.latestRefreshedSeason ? `, latest ${status.latestRefreshedSeason}` : ""}.
          </p>
        )}
      </section>
    </div>
  );
}
