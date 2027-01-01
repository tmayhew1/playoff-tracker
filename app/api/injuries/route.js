import { ESPN, ESPN_TO_NBA, fetchEspnJson, liveRosters } from "../_lib/espn-rosters";
import { parseEspnInjuryReport } from "../../lib/injuries";

export const runtime = "nodejs";
export const maxDuration = 15;
// The injury report moves through the day and again in the hours before a
// tip; ten minutes keeps a pregame card current without a request a tap.
export const revalidate = 600;

// The league's current injury report, for the Live tab's pregame card: who
// is ruled out of tonight's games and who is listed but expected to play.
// ESPN's injuries feed (lib/injuries.js parseEspnInjuryReport), each player
// on his NBA tricode:
//   { asOf, players: [{ name, team, out, status, injury, note, date }], rosters }
// When the feed can't be read `players` is null, and the card says the
// report is unavailable rather than showing everyone as playing.
// `rosters` is every team's players as of now ({ tricode: [names] }, null when
// ESPN can't be read): a traded player isn't an injury, so the report alone
// leaves him in for the team he last played for.

// The feed's team blocks are named in full; an entry without its athlete's
// team abbreviation is placed by that name.
const BY_NAME = {
  "Atlanta Hawks": "ATL", "Boston Celtics": "BOS", "Brooklyn Nets": "BKN", "Charlotte Hornets": "CHA", "Chicago Bulls": "CHI",
  "Cleveland Cavaliers": "CLE", "Dallas Mavericks": "DAL", "Denver Nuggets": "DEN", "Detroit Pistons": "DET", "Golden State Warriors": "GSW",
  "Houston Rockets": "HOU", "Indiana Pacers": "IND", "LA Clippers": "LAC", "Los Angeles Clippers": "LAC", "Los Angeles Lakers": "LAL",
  "Memphis Grizzlies": "MEM", "Miami Heat": "MIA", "Milwaukee Bucks": "MIL", "Minnesota Timberwolves": "MIN", "New Orleans Pelicans": "NOP",
  "New York Knicks": "NYK", "Oklahoma City Thunder": "OKC", "Orlando Magic": "ORL", "Philadelphia 76ers": "PHI", "Phoenix Suns": "PHX",
  "Portland Trail Blazers": "POR", "Sacramento Kings": "SAC", "San Antonio Spurs": "SAS", "Toronto Raptors": "TOR", "Utah Jazz": "UTA",
  "Washington Wizards": "WAS",
};

async function injuryReport() {
  try {
    const players = parseEspnInjuryReport(await fetchEspnJson(`${ESPN}/injuries`, revalidate)).map(({ teamName, team, ...p }) => ({
      ...p, team: (team && (ESPN_TO_NBA[team] || team)) || BY_NAME[teamName] || null,
    }));
    return { players };
  } catch (e) {
    return { players: null, error: e.message || "Injury report unavailable" };
  }
}

export async function GET() {
  const [report, rosters] = await Promise.all([injuryReport(), liveRosters(revalidate)]);
  return Response.json({ asOf: new Date().toISOString(), ...report, rosters }, {
    headers: { "Cache-Control": report.players && rosters ? "public, s-maxage=600, stale-while-revalidate=1800" : "no-store" },
  });
}
