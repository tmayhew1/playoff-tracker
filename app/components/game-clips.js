"use client";

import { useEffect, useState } from "react";
import { normalizeName } from "../lib/format";
import { gameVideo, playerVideos, shortTitle } from "../lib/game-videos";
import { etDate, seasonOf } from "../lib/regular-season-games";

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

// One video as a line that opens YouTube's player under it. Nothing loads
// from YouTube until it's tapped; tapping again shuts it. YouTube asks for a
// player at least 200px tall, which 16:9 misses on a narrow phone.
function VideoRow({ video, label }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="w-full flex items-baseline gap-2 py-2 text-left text-[11px] text-stone-800 hover:text-stone-950">
        <span className="shrink-0 text-[9px] text-stone-500" aria-hidden>{open ? "▾" : "▶"}</span>
        <span className="flex-1 min-w-0 underline decoration-stone-300 underline-offset-2">{label}</span>
        <span className="shrink-0 text-[10px] text-stone-500">{open ? "Close" : "YouTube"}</span>
      </button>
      {open && (
        <iframe
          src={`https://www.youtube.com/embed/${video.id}?autoplay=1&playsinline=1`}
          title={video.title}
          className="block w-full aspect-video min-h-[200px] border-0 bg-black"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      )}
    </div>
  );
}

// The game's full highlights, over its box score.
export function GameVideo({ videos, game }) {
  const v = gameVideo(videos, game.away.tri, game.home.tri);
  return v ? <VideoRow key={v.id} video={v} label="Watch the game highlights" /> : null;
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
