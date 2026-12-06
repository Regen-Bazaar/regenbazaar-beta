// "0.15 per tree": the unit after "per" is singular. Weight tables store the plural noun ("trees", "people").
const IRREGULAR: Record<string, string> = { people: "person", women: "woman", men: "man", children: "child" };

export function singularUnit(unit: string): string {
  if (IRREGULAR[unit]) return IRREGULAR[unit];
  if (/ies$/.test(unit)) return `${unit.slice(0, -3)}y`; // families -> family
  if (/[^s]s$/.test(unit) && !/^[A-Z0-9]+s$/.test(unit)) return unit.slice(0, -1); // trees -> tree; kg, ha·yr, FTE stay
  return unit;
}
