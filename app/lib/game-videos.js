// The NBA's own YouTube videos, put to the games and players they show.
//
// Its channel titles a night's videos one way: "KNICKS at SUNS | FULL GAME
// HIGHLIGHTS | December 31, 2026" for a game, "Devin Booker DOMINATED with 37
// PTS, 6 REB & 9 AST | December 31, 2026" for a player. The date is the
// game's, so a title without one (a press conference, a countdown) is never
// shown beside a box score.

const NICKNAME = {
  ATL: "hawks", BOS: "celtics", BKN: "nets", CHA: "hornets", CHI: "bulls", CLE: "cavaliers", DAL: "mavericks", DEN: "nuggets",
  DET: "pistons", GSW: "warriors", HOU: "rockets", IND: "pacers", LAC: "clippers", LAL: "lakers", MEM: "grizzlies", MIA: "heat",
  MIL: "bucks", MIN: "timberwolves", NOP: "pelicans", NYK: "knicks", OKC: "thunder", ORL: "magic", PHI: "76ers", PHX: "suns",
  POR: "blazers", SAC: "kings", SAS: "spurs", TOR: "raptors", UTA: "jazz", WAS: "wizards",
};
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// Words only: lower case, accents, punctuation and name suffixes off.
const fold = (s) => ` ${(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[.'’]/g, "")
  .split(/[^a-z0-9]+/).filter((w) => w && !/^(jr|sr|ii|iii|iv)$/.test(w)).join(" ")} `;

// "... | December 31, 2026" -> "2026-12-31", or null.
export function titleDate(title) {
  const m = /\|\s*([A-Za-z]+) (\d{1,2}), (\d{4})\s*$/.exec(title || "");
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

// The title without its date, which the box score already gives.
export const shortTitle = (title) => title.replace(/\s*\|[^|]*$/, "");

// A day's videos ({ id, title }) -> the one of this game's full highlights,
// the standard cut before the extended one, or null.
export function gameVideo(videos, away, home) {
  if (!NICKNAME[away] || !NICKNAME[home]) return null;
  const matchup = ` ${NICKNAME[away]} at ${NICKNAME[home]} `;
  const full = (videos || []).filter((v) => {
    const t = fold(v.title).replace("trail blazers", "blazers");
    return t.includes(" full game highlights ") && t.replace(/^ extended/, "").startsWith(matchup);
  });
  return full.find((v) => !/^\s*extended/i.test(v.title)) || full[0] || null;
}

// A day's videos -> those whose title names the player in full.
export function playerVideos(videos, name) {
  const key = fold(name);
  return key.trim().includes(" ") ? (videos || []).filter((v) => fold(v.title).includes(key)) : [];
}
