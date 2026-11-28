// What a stored impact says in plain numbers: "3,000 mangroves", "380 kg of waste". Read from the scoring
// result that is already stored; nothing is rescored here. Pure, so client components can use it too.
import { actionLabel } from "@rb/impact-engine";
import type { IconName } from "../components/ui/Icon";
import type { ImpactDomain } from "@rb/impact-engine";

// icon, the noun for a tile ("kg of waste"), the short form for a card line when it differs ("kg")
const ACTIONS: Record<string, [IconName, string, string?]> = {
  trees_planted: ["tree", "trees"],
  mangroves_planted: ["sprout", "mangroves"],
  coral_planted: ["reef", "coral fragments"],
  waste_collected_kg: ["bag", "kg of waste", "kg"],
  plastic_recycled_kg: ["refresh", "kg recycled"],
  co2_offset_ton: ["globe", "t CO2"],
  hectares_restored: ["grass", "ha restored"],
  water_purified_liters: ["drop", "litres of water"],
  renewable_energy_kwh: ["spark", "kWh"],
  animals_rescued: ["heart", "animals rescued", "rescued"],
  animals_sterilized: ["paw", "animals sterilised", "sterilised"],
  animals_treated: ["paw", "animals treated", "treated"],
  animals_adopted: ["heart", "animals adopted", "adopted"],
  wildlife_released: ["paw", "animals released", "released"],
  students_taught: ["cap", "students"],
  workshops_held: ["book", "workshops"],
  scholarships_granted: ["cap", "scholarships"],
  teachers_trained: ["users", "teachers"],
  books_distributed: ["book", "books"],
  schools_built: ["city", "schools"],
  meals_provided: ["cup", "meals"],
  people_housed: ["city", "people housed"],
  microloans_issued: ["wallet", "microloans"],
  jobs_created: ["tool", "jobs"],
  families_supported: ["users", "families"],
  clean_water_access_people: ["drop", "people with clean water"],
  people_trained: ["users", "people trained"],
  volunteers_mobilized: ["users", "volunteers"],
  women_empowered: ["users", "women"],
  community_events_held: ["calendar", "events"],
  patients_treated: ["heart", "patients"],
  vaccinations_administered: ["shield", "vaccinations"],
  medical_kits_distributed: ["heart", "medical kits"],
  mental_health_sessions: ["chat", "sessions"],
};

export const AREA_ICON: Record<ImpactDomain, IconName> = {
  environment: "sprout",
  animal_welfare: "paw",
  education: "cap",
  poverty: "wallet",
  social: "users",
  health: "heart",
};

// Short area names for chips (the full names live in impact-view.ts).
export const AREA_CHIP: Record<ImpactDomain, string> = {
  environment: "Environment",
  animal_welfare: "Animals",
  education: "Education",
  poverty: "Poverty",
  social: "Social",
  health: "Health",
};

export function isArea(x: unknown): x is ImpactDomain {
  return typeof x === "string" && x in AREA_ICON;
}

export interface Fact {
  actionType: string;
  icon: IconName;
  quantity: number;
  num: string; // "3,000"
  noun: string; // "mangroves"
  short: string; // "3,000 mangroves", "380 kg"
}

export function fmtQty(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return n >= 100 ? Math.round(n).toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

/** One fact per kind of action, in the order the scoring result lists them. Lines with no quantity are skipped. */
export function impactFacts(ivResult: unknown): Fact[] {
  const breakdown = (ivResult as { breakdown?: unknown } | null)?.breakdown;
  if (!Array.isArray(breakdown)) return [];
  const sums = new Map<string, number>();
  for (const b of breakdown as { actionType?: unknown; quantity?: unknown }[]) {
    const q = Number(b?.quantity);
    if (typeof b?.actionType !== "string" || !Number.isFinite(q) || q <= 0) continue;
    sums.set(b.actionType, (sums.get(b.actionType) ?? 0) + q);
  }
  return [...sums].map(([actionType, quantity]) => {
    const known = ACTIONS[actionType];
    const noun = known ? known[1] : actionLabel(actionType).toLowerCase();
    const num = fmtQty(quantity);
    return { actionType, icon: known ? known[0] : "seal", quantity, num, noun, short: `${num} ${known?.[2] ?? noun}` };
  });
}

const REGION = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;

/** Country of the work, when the creator gave one ("TH" -> "Thailand"). The product stores no place name yet. */
export function countryName(context: unknown): string | null {
  const code = (context as { country?: unknown } | null)?.country;
  if (typeof code !== "string" || !/^[A-Z]{2}$/.test(code)) return null;
  try {
    const name = REGION?.of(code);
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}

export function countryCode(context: unknown): string | null {
  return countryName(context) ? ((context as { country: string }).country as string) : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function ym(v: unknown): [number, number] | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})/.exec(v) : null;
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? [Number(m[1]), month - 1] : null;
}

/** "March 2026", "Jan to Jun 2026", "Nov 2025 to Feb 2026"; null when the creator gave no period. */
export function periodText(context: unknown): string | null {
  const c = (context ?? {}) as { periodStart?: unknown; periodEnd?: unknown };
  const a = ym(c.periodStart);
  const b = ym(c.periodEnd) ?? a;
  const s = a ?? b;
  if (!s || !b) return null;
  if (s[0] === b[0] && s[1] === b[1]) return `${MONTHS_FULL[s[1]]} ${s[0]}`;
  if (s[0] === b[0]) return `${MONTHS[s[1]]} to ${MONTHS[b[1]]} ${b[0]}`;
  return `${MONTHS[s[1]]} ${s[0]} to ${MONTHS[b[1]]} ${b[0]}`;
}

export function dateText(d: Date | string | null | undefined): string {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(x.getTime())) return "";
  return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
}

/** "P2" -> 2; no level (scored before proof levels) -> 0. */
export function proofNumber(level: string | null | undefined): number {
  const m = /^P([0-4])$/.exec(level ?? "");
  return m ? Number(m[1]) : 0;
}

export const PROOF_NAME = ["", "Public trace", "Dated and placed", "Confirmed by a second party", "Measured by a third party"] as const;
