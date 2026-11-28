// Shape of GET /api/my-impact (dates arrive as ISO strings) and small helpers shared by the buyer screens.
import type { AreaLevel, AreaPoints, Badge, Streak, UnitTotal } from "@rb/impact-engine";
import type { IconName } from "../ui/Icon";
import { AREA_CHIP, AREA_ICON, isArea } from "../../lib/impact-facts";

export type Dated<T> = Omit<T, "earnedAt"> & { earnedAt: string | null };

export interface CollectionItem {
  chainId: number;
  network: string | null;
  tokenContract: string;
  tokenId: string;
  submissionId: string | null;
  title: string | null;
  domain: string | null;
  proofLevel: string | null;
  editionsHeld: number;
  editionsRetired: number;
  maxEditions: number | null;
  own: boolean;
  withdrawn: boolean;
  withdrawnAt: string | null;
  withdrawnReason: string | null;
  points: AreaPoints;
  pointsPerEdition: AreaPoints;
  sdgs: number[];
  tokenUrl: string | null;
  units: UnitTotal[];
  lastBought: string | null;
}

export interface MyImpactData {
  wallet: string;
  points: AreaPoints;
  levels: AreaLevel[];
  nextUp: AreaLevel | null;
  areasOpened: number;
  trwiCount: number;
  editionsHeld: number;
  editionsRetired: number;
  badges: Dated<Badge>[];
  impactBadges: Dated<Badge>[];
  closest: Dated<Badge> | null;
  units: UnitTotal[];
  streak: Streak;
  updatedAt: string | null;
  collection: CollectionItem[];
}

export const areaName = (a: string) => (isArea(a) ? AREA_CHIP[a] : a);
export const areaIcon = (a: string | null | undefined): IconName => (a && isArea(a) ? AREA_ICON[a] : "seal");

// Icons of the action kinds most often seen; others take their area's icon.
const ACTION_ICON: Record<string, IconName> = {
  trees_planted: "tree",
  mangroves_planted: "sprout",
  coral_planted: "reef",
  waste_collected_kg: "trash",
  plastic_recycled_kg: "refresh",
  hectares_restored: "grass",
  students_taught: "cap",
  workshops_held: "book",
  books_distributed: "book",
  meals_provided: "cup",
  volunteers_mobilized: "users",
  patients_treated: "heart",
};
export const unitIcon = (u: Pick<UnitTotal, "actionType" | "domain">): IconName => ACTION_ICON[u.actionType] ?? areaIcon(u.domain);

export function fmtAmount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 100) return Math.round(n).toLocaleString("en-US");
  if (n >= 10) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtDate(iso: string | Date | null | undefined): string {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "updated 3 minutes ago" for the record's last read. */
export function updatedAgo(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 2) return "updated just now";
  if (min < 90) return `updated ${min} minutes ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `updated ${h} hours ago` : `updated ${Math.round(h / 24)} days ago`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
