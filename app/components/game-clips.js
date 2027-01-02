"use client";

import { useEffect, useState } from "react";
import { normalizeName } from "../lib/format";
import { seasonOf } from "../lib/regular-season-games";

// A finished game's ESPN clips (/api/clips), asked for once `want` is true (a
// player's card is open). ESPN keeps clips for the season in progress only
// and files them under its own nine-digit game ids, so any other game isn't
// asked about. Empty until they load, and when there are none.
const NONE = [];
export function useGameClips(game, want) {
  const [got, setGot] = useState(null);
  const id = String(game.gameId ?? "");
  const has = game.gameStatus === 3 && /^\d{9}$/.test(id)
    && !!game.gameDateTimeUTC && seasonOf(new Date(game.gameDateTimeUTC)) === seasonOf();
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
