// What the full box's period label reads: "Full game", "1st quarter" ...
// "4th quarter", "Overtime", "2nd overtime".
const ORD = ["1st", "2nd", "3rd", "4th", "5th", "6th"];
export function periodName(key) {
  if (key === "game") return "Full game";
  const q = /^q([1-4])$/.exec(key);
  if (q) return `${ORD[q[1] - 1]} quarter`;
  const ot = /^ot(\d+)$/.exec(key);
  if (ot) return ot[1] === "1" ? "Overtime" : `${ORD[ot[1] - 1] || `${ot[1]}th`} overtime`;
  return key;
}
