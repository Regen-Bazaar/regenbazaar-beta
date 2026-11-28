// UN Sustainable Development Goals: official colours and short names for chips, squares and the emblem ring.

export const SDG_COLORS: Record<number, string> = {
  1: "#E5243B", 2: "#DDA63A", 3: "#4C9F38", 4: "#C5192D", 5: "#FF3A21", 6: "#26BDE2", 7: "#FCC30B",
  8: "#A21942", 9: "#FD6925", 10: "#DD1367", 11: "#FD9D24", 12: "#BF8B2E", 13: "#3F7E44", 14: "#0A97D9",
  15: "#56C02B", 16: "#00689D", 17: "#19486A",
};

export const SDG_SHORT: Record<number, string> = {
  1: "No poverty",
  2: "Zero hunger",
  3: "Good health",
  4: "Quality education",
  5: "Gender equality",
  6: "Clean water",
  7: "Clean energy",
  8: "Decent work",
  9: "Industry and innovation",
  10: "Reduced inequalities",
  11: "Sustainable cities",
  12: "Responsible consumption",
  13: "Climate action",
  14: "Life below water",
  15: "Life on land",
  16: "Peace and justice",
  17: "Partnerships",
};

/** "SDG-13" -> 13; anything that is not one of the 17 goals -> null. */
export function sdgNumber(tag: string): number | null {
  const n = Number(String(tag).replace(/\D/g, ""));
  return SDG_COLORS[n] ? n : null;
}

/** Goal numbers of a stored tag list, unique, in the stored order. */
export function sdgNumbers(tags: unknown): number[] {
  if (!Array.isArray(tags)) return [];
  const out: number[] = [];
  for (const t of tags) {
    const n = sdgNumber(String(t));
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Text colour on a goal square: the one of ink and white with the higher contrast. */
export function sdgInk(n: number): string {
  const l = luminance(SDG_COLORS[n] ?? "#000000");
  const onWhite = 1.05 / (l + 0.05);
  const onInk = (l + 0.05) / (luminance("#25150d") + 0.05);
  return onInk > onWhite ? "#25150d" : "#ffffff";
}
