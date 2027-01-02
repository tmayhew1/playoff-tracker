"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { normalizeName } from "../lib/format";
import { gameVideo, playerVideos, shortTitle } from "../lib/game-videos";
import { etDate, seasonOf } from "../lib/regular-season-games";
import { scrollBehavior } from "../lib/motion";

const thisSeason = (game) => game.gameStatus === 3 && !!game.gameDateTimeUTC
  && seasonOf(new Date(game.gameDateTimeUTC)) === seasonOf();

// A finished game's ESPN clips (/api/clips), asked for once `want` is true (a
// player's card is open). ESPN keeps clips for the season in progress only
// and files them under its own nine-digit game ids, so any other game isn't
// asked about. Empty until they load, and when there are none.
const NONE = [];
export function useGameClips(game, want) {
  const [got, setGot] = useState(null);
  const id = String(game.gameId ?? "");
  const has = /^\d{9}$/.test(id) && thisSeason(game);
  const loaded = got?.id === id;
  useEffect(() => {
    if (!want || !has || loaded) return;
    let cancelled = false;
    fetch(`/api/clips?gameId=${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.clips) setGot({ id, clips: d.clips }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [want, has, loaded, id]);
  return loaded ? got.clips : NONE;
}

// One player's clips from the game, under his card. Each opens on ESPN.
export function PlayerClips({ clips, name }) {
  const own = (clips || NONE).filter((c) => normalizeName(c.player) === normalizeName(name));
  if (!own.length) return null;
  return (
    <div className="px-2 pt-2 pb-3 border-t border-stone-200">
      <div className="text-[9px] uppercase tracking-widest text-stone-500 pb-1">Clips from this game • tap to watch on ESPN</div>
      {own.map((c) => (
        <a key={c.id} href={c.url} target="_blank" rel="noopener noreferrer"
          className="flex items-baseline gap-2 py-2 border-t border-stone-100 text-[11px] text-stone-800 hover:text-stone-950">
          <span className="flex-1 min-w-0 underline decoration-stone-300 underline-offset-2">{c.title}</span>
          {c.seconds ? <span className="shrink-0 tabular-nums text-[10px] text-stone-500">{c.seconds} sec</span> : null}
        </a>
      ))}
    </div>
  );
}

// The NBA's YouTube videos from a finished game's date (/api/videos), asked
// for once `want` is true (the game's box or a player's card is open). Empty
// until they load, and when there are none.
export function useGameVideos(game, want) {
  const [got, setGot] = useState(null);
  const date = thisSeason(game) ? etDate(game.gameDateTimeUTC) : null;
  const loaded = !!date && got?.date === date;
  useEffect(() => {
    if (!want || !date || loaded) return;
    let cancelled = false;
    fetch(`/api/videos?date=${date}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.videos) setGot({ date, videos: d.videos }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [want, date, loaded]);
  return loaded ? got.videos : NONE;
}

// A video's line in the box score: tap to play it pinned (PinnedVideo), tap
// again to shut it. `desk` is the game's { list, openId, toggle }.
function VideoRow({ video, label, desk }) {
  const open = desk.openId === video.id;
  return (
    <button type="button" onClick={(e) => desk.toggle(video, e.currentTarget)} aria-expanded={open}
      className="w-full flex items-baseline gap-2 py-2 text-left text-[11px] text-stone-800 hover:text-stone-950">
      <span className="shrink-0 text-[9px] text-stone-500" aria-hidden>{open ? "▾" : "▶"}</span>
      <span className="flex-1 min-w-0 underline decoration-stone-300 underline-offset-2">{label}</span>
      <span className="shrink-0 text-[10px] text-stone-500">{open ? "Close" : "YouTube"}</span>
    </button>
  );
}

// The game's full highlights, over its box score.
export function GameVideo({ desk, game }) {
  const v = gameVideo(desk.list, game.away.tri, game.home.tri);
  return v ? <VideoRow video={v} label="Watch the game highlights" desk={desk} /> : null;
}
export const isGameVideo = (video, game) => !!gameVideo([video], game.away.tri, game.home.tri);

// The NBA's videos about one player that day, under his card.
export function PlayerVideos({ desk, name }) {
  const own = playerVideos(desk?.list, name);
  if (!own.length) return null;
  return (
    <div className="px-2 pt-2 pb-2 border-t border-stone-200">
      <div className="text-[9px] uppercase tracking-widest text-stone-500">NBA video • tap to watch here</div>
      {own.map((v) => <VideoRow key={v.id} video={v} label={shortTitle(v.title)} desk={desk} />)}
    </div>
  );
}

// The one open video on the page: opening another shuts it, so two never play
// at once. `room` is the height the page is giving the pinned player, handed
// on from one video to the next.
let shutOpen = null;
let room = 0;

// The open video, pinned to the top of the screen under its game's final
// score, the box score scrolling beneath. It belongs to the game (GameBanner),
// not to the line that opened it, so it plays on as player cards open and
// shut. Opening it brings `target()` up to sit right under it; the score goes
// back to the game (`onScore`). The page is given the player's height at its
// top, so it covers nothing there, and jumps to a row stop below it. YouTube
// asks for a player at least 200px tall, and nothing laid over it.
export function PinnedVideo({ video, game, onShut, onScore, target }) {
  const ref = useRef(null);
  const shutRef = useRef(onShut);
  shutRef.current = onShut;
  const targetRef = useRef(target);
  targetRef.current = target;

  useLayoutEffect(() => {
    const shut = () => shutRef.current();
    if (shutOpen) shutOpen();
    shutOpen = shut;
    return () => { if (shutOpen === shut) shutOpen = null; };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement, { body } = document;
    // The room made above the page moves it; scrolling by as much holds it
    // still. The browser's own correction (Safari has none) stays off.
    const makeRoom = (h) => {
      if (h === room) return; // even a scroll by nothing would stop one under way
      body.style.paddingTop = h ? `${h}px` : "";
      root.style.scrollPaddingTop = h ? `${h}px` : "";
      window.scrollBy({ top: h - room, behavior: "instant" });
      room = h;
    };
    root.style.overflowAnchor = "none";
    makeRoom(ref.current.offsetHeight);
    const ro = new ResizeObserver(() => { if (ref.current) makeRoom(ref.current.offsetHeight); });
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      if (shutOpen) return; // the next video has the room now
      makeRoom(0);
      root.style.overflowAnchor = "";
    };
  }, []);

  useEffect(() => {
    targetRef.current()?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  }, [video.id]);

  const { away, home } = game;
  const side = (t, won) => <span className={won ? "font-bold text-stone-900" : "text-stone-500"}>{t.tri} {t.score}</span>;
  return (
    <div ref={ref} style={{ width: "min(100vw, max(356px, 90vh), 480px)" }}
      className="fixed top-0 left-1/2 -translate-x-1/2 z-40 bg-white border-b border-stone-400 shadow-md">
      <div className="flex items-stretch">
        <button type="button" onClick={onScore} aria-label="Back to this game" className="flex-1 min-w-0 flex items-baseline gap-2 px-3 py-2 text-left">
          <span className="text-sm tabular-nums">{side(away, away.score > home.score)} <span className="text-stone-400">—</span> {side(home, home.score > away.score)}</span>
          <span className="text-[10px] uppercase tracking-wider text-stone-500">Final</span>
        </button>
        <button type="button" onClick={onShut} className="shrink-0 px-3 py-2 text-[11px] font-semibold text-stone-600">Close</button>
      </div>
      <iframe
        src={`https://www.youtube.com/embed/${video.id}?autoplay=1&playsinline=1`}
        title={video.title}
        className="block w-full aspect-video min-h-[200px] border-0 bg-black"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    </div>
  );
}
