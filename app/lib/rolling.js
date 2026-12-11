// Trailing rolling average over a per-game series, for the VA by Game chart's
// trend line. Each point is the mean of the last `n` games played up to and
// including that one. A game sat out (null) has no point and is skipped by
// the window, so a DNP never reads as a zero. The first point appears at the
// n-th game played: a "5-game average" always averages five games.
export function rollingAverage(values, n) {
  if (!Array.isArray(values)) return [];
  if (!(n > 1)) return values.slice();
  const out = Array(values.length).fill(null);
  const win = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v)) continue;
    win.push(v);
    sum += v;
    if (win.length > n) sum -= win.shift();
    if (win.length === n) out[i] = sum / n;
  }
  return out;
}

// The windows the chart offers, and the fewest games played a line needs
// before a window is worth offering (twice the window, so the trend line
// spans at least as many games as it averages).
export const ROLLING_WINDOWS = [3, 5];
export const rollingWindowsFor = (values) => {
  const played = (values || []).filter((v) => v != null && Number.isFinite(v)).length;
  return ROLLING_WINDOWS.filter((w) => played >= 2 * w);
};
