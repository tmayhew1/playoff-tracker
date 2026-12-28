"use client";

// The number columns of an awards table, each a tap from sorting it high to
// low. `cols` are { key, label, width, title, value(row) }; the column in use
// is dark with an arrow. An arrow wider than its column spills into the gap on
// its left, so nothing moves when the sort changes.
export function SortHeads({ cols, sortKey, onSort }) {
  return cols.map((c) => (
    <button key={c.key} type="button" title={c.title} aria-label={`Sort by ${c.label}`} aria-pressed={sortKey === c.key}
      onClick={() => onSort(c.key)}
      className={`${c.width} shrink-0 -my-1 py-1 flex justify-end uppercase tracking-wider whitespace-nowrap ${sortKey === c.key ? "text-stone-900 font-semibold" : "hover:text-stone-600"}`}>
      {c.label}{sortKey === c.key && <span aria-hidden>▾</span>}
    </button>
  ));
}

// Rows by one column, high to low; ties keep the order they came in, and a row
// with nothing in the column goes last.
export function sortByCol(rows, cols, key) {
  const { value } = cols.find((c) => c.key === key);
  const of = (r) => value(r) ?? -Infinity;
  return [...rows].sort((a, b) => { const x = of(a), y = of(b); return x === y ? 0 : y > x ? 1 : -1; });
}
