// Who may open a partner's cabinet. The only access rule of the cabinet is here: an active row (removedAt is null)
// for the wallet the creator sign-in proved, read from the database on every request.
import { and, asc, eq, isNull } from "drizzle-orm";
import { partnerMembers, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";

export type MemberRole = "owner" | "member";
export const isMemberRole = (v: unknown): v is MemberRole => v === "owner" || v === "member";

export interface Membership {
  partnerId: string;
  name: string;
  logoPath: string | null;
  role: MemberRole;
}

/** The partners this wallet is an active member of, by name. */
export async function membershipsOf(db: DB, wallet: string): Promise<Membership[]> {
  const rows = await db
    .select({ partnerId: partners.id, name: partners.name, logoPath: partners.logoPath, role: partnerMembers.role })
    .from(partnerMembers)
    .innerJoin(partners, eq(partnerMembers.partnerId, partners.id))
    .where(and(eq(partnerMembers.wallet, wallet.toLowerCase()), isNull(partnerMembers.removedAt)))
    .orderBy(asc(partners.name));
  return rows.map((r) => ({ ...r, role: r.role === "owner" ? "owner" : "member" }));
}

export interface Member {
  id: string;
  wallet: string;
  name: string;
  role: MemberRole;
}

/** Active members of one partner: owners first, then by the date they were added. */
export async function membersOf(db: DB, partnerId: string): Promise<Member[]> {
  const rows = await db
    .select()
    .from(partnerMembers)
    .where(and(eq(partnerMembers.partnerId, partnerId), isNull(partnerMembers.removedAt)))
    .orderBy(asc(partnerMembers.addedAt));
  return rows
    .map((r): Member => ({ id: r.id, wallet: r.wallet, name: r.name, role: r.role === "owner" ? "owner" : "member" }))
    .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner"));
}
