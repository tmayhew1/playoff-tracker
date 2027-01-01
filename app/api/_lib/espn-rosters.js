// Every team's current roster, read from ESPN: the Look Ahead's
// (/api/projections) and NBA Today's (/api/injuries). `revalidate` is how long
// a read is kept, in seconds.

export const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
export const ESPN_TO_NBA = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };

export async function fetchEspnJson(url, revalidate, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, next: { revalidate } });
    if (!res.ok) throw new Error(`${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

// { NBA tricode: [display names] } for all 30 teams, or null.
export async function liveRosters(revalidate) {
  try {
    const list = await fetchEspnJson(`${ESPN}/teams`, revalidate);
    const teams = (list?.sports?.[0]?.leagues?.[0]?.teams || []).map((t) => t.team).filter((t) => t?.id);
    if (teams.length < 30) return null;
    const out = {};
    await Promise.all(teams.map(async (t) => {
      const d = await fetchEspnJson(`${ESPN}/teams/${t.id}/roster`, revalidate);
      const tri = ESPN_TO_NBA[t.abbreviation] || t.abbreviation;
      out[tri] = (d?.athletes || []).map((a) => a.fullName || a.displayName).filter(Boolean);
    }));
    // A partial answer would quietly drop whole teams' players — all or nothing.
    return Object.keys(out).length >= 30 && Object.values(out).every((r) => r.length) ? out : null;
  } catch {
    return null;
  }
}
