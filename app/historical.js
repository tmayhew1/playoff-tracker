// Historical past-year draft results.

import games202526 from "./data/history-2025-26.json";
import games202425 from "./data/history-2024-25.json";
import games202324 from "./data/history-2023-24.json";

// Baked per-game data + box scores, produced by scripts/R/fetch_historical.R.
// Empty `series` until the script is run; the UI degrades gracefully.
export const HISTORY_GAMES = {
  "2025-26": games202526,
  "2024-25": games202425,
  "2023-24": games202324,
};

export const HISTORY = {
  "2025-26": {
    label: "2025-26 Season",
    champion: "New York Knicks",
    teams: {
      // Spencer
      SAS: { name: "Spurs",    seed: 2, owner: "Spencer", conf: "W" },
      DEN: { name: "Nuggets",  seed: 3, owner: "Spencer", conf: "W" },
      CLE: { name: "Cavs",     seed: 4, owner: "Spencer", conf: "E" },
      HOU: { name: "Rockets",  seed: 5, owner: "Spencer", conf: "W" },
      NYK: { name: "Knicks",   seed: 3, owner: "Spencer", conf: "E" },
      ORL: { name: "Magic",    seed: 8, owner: "Spencer", conf: "E" },
      PHI: { name: "76ers",    seed: 7, owner: "Spencer", conf: "E" },
      PHX: { name: "Suns",     seed: 8, owner: "Spencer", conf: "W" },
      // Trey
      OKC: { name: "Thunder",  seed: 1, owner: "Trey",    conf: "W" },
      BOS: { name: "Celtics",  seed: 2, owner: "Trey",    conf: "E" },
      MIN: { name: "Wolves",   seed: 6, owner: "Trey",    conf: "W" },
      DET: { name: "Pistons",  seed: 1, owner: "Trey",    conf: "E" },
      ATL: { name: "Hawks",    seed: 6, owner: "Trey",    conf: "E" },
      LAL: { name: "Lakers",   seed: 4, owner: "Trey",    conf: "W" },
      TOR: { name: "Raptors",  seed: 5, owner: "Trey",    conf: "E" },
      POR: { name: "Blazers",  seed: 7, owner: "Trey",    conf: "W" },
    },
    // Results straight from the baked history-2025-26.json series winners.
    bracket: {
      r1: [
        { teams: ["DET", "ORL"], winner: "DET" },
        { teams: ["CLE", "TOR"], winner: "CLE" },
        { teams: ["NYK", "ATL"], winner: "NYK" },
        { teams: ["BOS", "PHI"], winner: "PHI" },
        { teams: ["OKC", "PHX"], winner: "OKC" },
        { teams: ["LAL", "HOU"], winner: "LAL" },
        { teams: ["DEN", "MIN"], winner: "MIN" },
        { teams: ["SAS", "POR"], winner: "SAS" },
      ],
      r2: [
        { teams: ["DET", "CLE"], winner: "CLE" },
        { teams: ["NYK", "PHI"], winner: "NYK" },
        { teams: ["OKC", "LAL"], winner: "OKC" },
        { teams: ["SAS", "MIN"], winner: "SAS" },
      ],
      r3: [
        { teams: ["NYK", "CLE"], winner: "NYK" },
        { teams: ["OKC", "SAS"], winner: "SAS" },
      ],
      r4: [
        { teams: ["SAS", "NYK"], winner: "NYK" },
      ],
    },
  },

  "2024-25": {
    label: "2024-25 Season",
    champion: "Oklahoma City Thunder",
    teams: {
      // Spencer
      BOS: { name: "Celtics",  seed: 2, owner: "Spencer", conf: "E" },
      MIL: { name: "Bucks",    seed: 5, owner: "Spencer", conf: "E" },
      DEN: { name: "Nuggets",  seed: 4, owner: "Spencer", conf: "W" },
      CLE: { name: "Cavs",     seed: 1, owner: "Spencer", conf: "E" },
      HOU: { name: "Rockets",  seed: 2, owner: "Spencer", conf: "W" },
      MIN: { name: "Wolves",   seed: 6, owner: "Spencer", conf: "W" },
      MEM: { name: "Grizzlies", seed: 8, owner: "Spencer", conf: "W" },
      ORL: { name: "Magic",    seed: 7, owner: "Spencer", conf: "E" },
      // Trey
      LAL: { name: "Lakers",   seed: 3, owner: "Trey",    conf: "W" },
      OKC: { name: "Thunder",  seed: 1, owner: "Trey",    conf: "W" },
      GSW: { name: "Warriors", seed: 7, owner: "Trey",    conf: "W" },
      LAC: { name: "Clippers", seed: 5, owner: "Trey",    conf: "W" },
      DET: { name: "Pistons",  seed: 6, owner: "Trey",    conf: "E" },
      NYK: { name: "Knicks",   seed: 3, owner: "Trey",    conf: "E" },
      MIA: { name: "Heat",     seed: 8, owner: "Trey",    conf: "E" },
      IND: { name: "Pacers",   seed: 4, owner: "Trey",    conf: "E" },
    },
    bracket: {
      r1: [
        { teams: ["CLE", "MIA"], winner: "CLE" },
        { teams: ["IND", "MIL"], winner: "IND" },
        { teams: ["NYK", "DET"], winner: "NYK" },
        { teams: ["BOS", "ORL"], winner: "BOS" },
        { teams: ["OKC", "MEM"], winner: "OKC" },
        { teams: ["LAL", "MIN"], winner: "MIN" },
        { teams: ["DEN", "LAC"], winner: "DEN" },
        { teams: ["HOU", "GSW"], winner: "GSW" },
      ],
      r2: [
        { teams: ["CLE", "IND"], winner: "IND" },
        { teams: ["BOS", "NYK"], winner: "NYK" },
        { teams: ["OKC", "DEN"], winner: "OKC" },
        { teams: ["MIN", "GSW"], winner: "MIN" },
      ],
      r3: [
        { teams: ["IND", "NYK"], winner: "IND" },
        { teams: ["OKC", "MIN"], winner: "OKC" },
      ],
      r4: [
        { teams: ["OKC", "IND"], winner: "OKC" },
      ],
    },
  },

  "2023-24": {
    label: "2023-24 Season",
    champion: "Boston Celtics",
    teams: {
      // Spencer
      BOS: { name: "Celtics",  seed: 1, owner: "Spencer", conf: "E" },
      PHI: { name: "76ers",    seed: 7, owner: "Spencer", conf: "E" },
      PHX: { name: "Suns",     seed: 6, owner: "Spencer", conf: "W" },
      LAC: { name: "Clippers", seed: 4, owner: "Spencer", conf: "W" },
      IND: { name: "Pacers",   seed: 6, owner: "Spencer", conf: "E" },
      OKC: { name: "Thunder",  seed: 1, owner: "Spencer", conf: "W" },
      CLE: { name: "Cavs",     seed: 4, owner: "Spencer", conf: "E" },
      ORL: { name: "Magic",    seed: 5, owner: "Spencer", conf: "E" },
      // Trey
      DEN: { name: "Nuggets",  seed: 2, owner: "Trey",    conf: "W" },
      DAL: { name: "Mavericks", seed: 5, owner: "Trey",    conf: "W" },
      LAL: { name: "Lakers",   seed: 7, owner: "Trey",    conf: "W" },
      MIN: { name: "Wolves",   seed: 3, owner: "Trey",    conf: "W" },
      NYK: { name: "Knicks",   seed: 2, owner: "Trey",    conf: "E" },
      MIL: { name: "Bucks",    seed: 3, owner: "Trey",    conf: "E" },
      NOP: { name: "Pelicans", seed: 8, owner: "Trey",    conf: "W" },
      MIA: { name: "Heat",     seed: 8, owner: "Trey",    conf: "E" },
    },
    bracket: {
      r1: [
        { teams: ["BOS", "MIA"], winner: "BOS" },
        { teams: ["NYK", "PHI"], winner: "NYK" },
        { teams: ["MIL", "IND"], winner: "IND" },
        { teams: ["CLE", "ORL"], winner: "CLE" },
        { teams: ["OKC", "NOP"], winner: "OKC" },
        { teams: ["DEN", "LAL"], winner: "DEN" },
        { teams: ["MIN", "PHX"], winner: "MIN" },
        { teams: ["LAC", "DAL"], winner: "DAL" },
      ],
      r2: [
        { teams: ["BOS", "CLE"], winner: "BOS" },
        { teams: ["NYK", "IND"], winner: "IND" },
        { teams: ["OKC", "DAL"], winner: "DAL" },
        { teams: ["DEN", "MIN"], winner: "MIN" },
      ],
      r3: [
        { teams: ["BOS", "IND"], winner: "BOS" },
        { teams: ["DAL", "MIN"], winner: "DAL" },
      ],
      r4: [
        { teams: ["BOS", "DAL"], winner: "BOS" },
      ],
    },
  },
};

const ROUND_BASE = { r1: 1, r2: 2, r3: 4, r4: 8 };
const ROUND_LABEL = { r1: "First Round", r2: "Conf Semis", r3: "Conf Finals", r4: "Finals" };
// Spelled out for the round headlines; ROUND_LABEL stays short for the small
// scoreboard rows that share a line with the opponent.
const ROUND_HEADLINE = { r1: "First Round", r2: "Conference Semifinals", r3: "Conference Finals", r4: "Finals" };

export function scoreHistory(season) {
  const h = HISTORY[season];
  if (!h) return null;
  const breakdown = { Spencer: [], Trey: [] };
  const rounds = [
    { key: "r1", series: h.bracket.r1 },
    { key: "r2", series: h.bracket.r2 },
    { key: "r3", series: h.bracket.r3 },
    { key: "r4", series: h.bracket.r4 },
  ];
  rounds.forEach(({ key, series }) => {
    series.forEach((s) => {
      const winTeam = h.teams[s.winner];
      const loseCode = s.teams[0] === s.winner ? s.teams[1] : s.teams[0];
      const loseTeam = h.teams[loseCode];
      if (!winTeam || !loseTeam) return;
      const base = ROUND_BASE[key];
      const diff = winTeam.seed - loseTeam.seed;
      const bonus = diff > 0 ? diff : 0;
      breakdown[winTeam.owner].push({
        round: ROUND_LABEL[key], roundKey: key,
        team: winTeam, opp: loseTeam, base, bonus, total: base + bonus,
      });
    });
  });
  const totals = {
    Spencer: breakdown.Spencer.reduce((a, x) => a + x.total, 0),
    Trey: breakdown.Trey.reduce((a, x) => a + x.total, 0),
  };
  return { breakdown, totals, meta: h };
}

// Two teams meet at most once in a postseason, so the unordered team pair
// is a unique series key — independent of how the data source labels rounds.
const teamPairKey = (teams) => [...teams].sort().join("-");

// Returns the bracket rounds for a season with each series' games attached.
// `gamesData` (from /api/history) takes precedence; falls back to any baked
// JSON, else empty games (UI degrades gracefully).
export function historyRounds(season, gamesData) {
  const h = HISTORY[season];
  if (!h) return null;
  const source = gamesData?.series ? gamesData : HISTORY_GAMES[season];
  const bySeries = {};
  for (const s of source?.series || []) {
    bySeries[teamPairKey(s.teams)] = s.games || [];
  }
  return ["r1", "r2", "r3", "r4"].map((key) => ({
    key,
    label: ROUND_HEADLINE[key],
    series: h.bracket[key].map((s) => {
      const loser = s.teams[0] === s.winner ? s.teams[1] : s.teams[0];
      return {
        teams: s.teams,
        winner: s.winner,
        loser,
        games: bySeries[teamPairKey(s.teams)] || [],
      };
    }),
  }));
}
