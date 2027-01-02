"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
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

// The one open video on the page: opening another shuts it, so two never play
// at once.
let shutOpen = null;

// Run `change` with a spot on the screen (`read` gives its top) held, so a player opening or
// shutting above the reader doesn't move what they're looking at. The
// browser's own scroll anchoring (Safari has none) is off meanwhile, or the
// two would correct the same jump twice.
function holdPlace(read, change) {
  const root = document.documentElement;
  root.style.overflowAnchor = "none";
  const before = read();
  flushSync(change);
  window.scrollBy({ top: read() - before, behavior: "instant" });
  requestAnimationFrame(() => requestAnimationFrame(() => { root.style.overflowAnchor = ""; }));
}

// One video as a line that opens YouTube's player under it. Nothing loads
// from YouTube until it's tapped; tapping again shuts it. Scrolled past, the
// open player pins to the top of the screen, over a bar that goes back to it
// (`pinLabel`) or shuts it, and drops into place on the way back up. Its
// place in the card is kept meanwhile, and the iframe is only restyled, never
// moved: moving it would reload the video. Pinned by position:fixed, as the
// leaderboard's header is, since sticky can't leave the card. YouTube asks
// for a player at least 200px tall, and nothing laid over it.
function VideoRow({ video, label, pinLabel }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const rootRef = useRef(null);
  const slotRef = useRef(null);
  const pinRef = useRef(null);

  const openIt = () => {
    const shut = shutOpen;
    if (shut) holdPlace(() => rootRef.current.getBoundingClientRect().top, () => { shut(); setOpen(true); });
    else setOpen(true);
  };
  const shutIt = () => holdPlace(() => rootRef.current.getBoundingClientRect()[pinned ? "bottom" : "top"], () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const shut = () => setOpen(false);
    shutOpen = shut;
    // The bottom margin counts everything below the screen as in view, so
    // only a slot whose top has gone off the top reads as out of it.
    const io = new IntersectionObserver(([e]) => setPinned(!e.isIntersecting), { rootMargin: "0px 0px 1000000px 0px" });
    io.observe(slotRef.current.firstElementChild);
    return () => {
      io.disconnect();
      setPinned(false);
      if (shutOpen === shut) shutOpen = null;
    };
  }, [open]);

  // While pinned, a jump to a row stops under the player, not behind it.
  useEffect(() => {
    if (!pinned) return;
    const root = document.documentElement;
    root.style.scrollPaddingTop = `${pinRef.current.offsetHeight}px`;
    return () => { root.style.scrollPaddingTop = ""; };
  }, [pinned]);

  return (
    <div ref={rootRef}>
      <button type="button" onClick={open ? shutIt : openIt} aria-expanded={open}
        className="w-full flex items-baseline gap-2 py-2 text-left text-[11px] text-stone-800 hover:text-stone-950">
        <span className="shrink-0 text-[9px] text-stone-500" aria-hidden>{open ? "▾" : "▶"}</span>
        <span className="flex-1 min-w-0 underline decoration-stone-300 underline-offset-2">{label}</span>
        <span className="shrink-0 text-[10px] text-stone-500">{open ? "Close" : "YouTube"}</span>
      </button>
      {open && (
        <div ref={slotRef} className="relative w-full aspect-video min-h-[200px] bg-stone-200">
          <span className="absolute top-0 left-0 h-px w-px" aria-hidden />
          <div ref={pinRef} style={pinned ? { width: "min(100vw, max(356px, 90vh), 480px)" } : undefined}
            className={pinned ? "fixed top-0 left-1/2 -translate-x-1/2 z-40 bg-white border-b border-stone-400 shadow-md" : "absolute inset-0"}>
            <iframe
              src={`https://www.youtube.com/embed/${video.id}?autoplay=1&playsinline=1`}
              title={video.title}
              className={`block w-full border-0 bg-black ${pinned ? "aspect-video min-h-[200px]" : "h-full"}`}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
            {pinned && (
              <div className="flex items-stretch text-[11px]">
                <button type="button" onClick={() => rootRef.current.scrollIntoView({ behavior: scrollBehavior(), block: "center" })}
                  className="flex-1 min-w-0 truncate text-left px-3 py-2.5 text-stone-800">
                  {pinLabel || label} <span className="text-stone-500" aria-hidden>↑</span>
                </button>
                <button type="button" onClick={shutIt} className="shrink-0 px-3 py-2.5 font-semibold text-stone-600">Close</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// The game's full highlights, over its box score.
export function GameVideo({ videos, game }) {
  const v = gameVideo(videos, game.away.tri, game.home.tri);
  return v ? <VideoRow key={v.id} video={v} label="Watch the game highlights" pinLabel={`${game.away.tri} @ ${game.home.tri} highlights`} /> : null;
}

// The NBA's videos about one player that day, under his card.
export function PlayerVideos({ videos, name }) {
  const own = playerVideos(videos, name);
  if (!own.length) return null;
  return (
    <div className="px-2 pt-2 pb-2 border-t border-stone-200">
      <div className="text-[9px] uppercase tracking-widest text-stone-500">NBA video • tap to watch here</div>
      {own.map((v) => <VideoRow key={v.id} video={v} label={shortTitle(v.title)} />)}
    </div>
  );
}
