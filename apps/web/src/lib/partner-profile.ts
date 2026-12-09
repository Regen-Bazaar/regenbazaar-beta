// The public page of a partner, edited by its owners and published after an admin reads it (step 10).
// The edit waits in partners.pending_profile; the page keeps its old text until an admin approves.
import { and, eq } from "drizzle-orm";
import { moderate } from "@rb/pipeline";
import { actionLog, partners, type PartnerPendingProfile } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { fields, memberOf, NOT_FOUND, refuse, type PartnerResult } from "./partner-answer";
import { partnerState } from "./partner-public";
import { PROFILE_LIMITS } from "./partner-profile-limits";

export { PROFILE_LIMITS };
const oneLine = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

export type ProfileFields = Pick<PartnerPendingProfile, "description" | "website" | "countries" | "checksText">;

/** Reads what an owner typed: lengths, an https link, a short list of countries, and the wording checked. */
export async function cleanProfile(raw: Record<string, unknown>): Promise<{ ok: true; value: ProfileFields } | { ok: false; error: string }> {
  const description = oneLine(raw.description);
  const [min, max] = PROFILE_LIMITS.description;
  if (description.length < min || description.length > max) return { ok: false, error: `describe what you do in ${min} to ${max} characters` };
  const checks = oneLine(raw.checksText);
  if (checks.length > PROFILE_LIMITS.checks) return { ok: false, error: `keep "what you check" under ${PROFILE_LIMITS.checks} characters` };
  let website: string | null = null;
  const site = typeof raw.website === "string" ? raw.website.trim() : "";
  if (site) {
    try {
      const u = new URL(site);
      if (u.protocol !== "https:" || site.length > PROFILE_LIMITS.website) throw new Error("bad");
      website = u.toString();
    } catch {
      return { ok: false, error: "the website must be a full link that starts with https://" };
    }
  }
  const list = Array.isArray(raw.countries) ? raw.countries : typeof raw.countries === "string" ? raw.countries.split(",") : [];
  const countries = [...new Set(list.map(oneLine).filter(Boolean))];
  if (countries.length > PROFILE_LIMITS.countries || countries.some((c) => c.length > PROFILE_LIMITS.country || /[<>\d]/.test(c))) return { ok: false, error: "write up to 10 country names" };
  if (!(await moderate([description, checks, countries.join(", ")].join("\n"))).allowed) return { ok: false, error: "this text could not be accepted. Change it and send it again." };
  return { ok: true, value: { description, website, countries, checksText: checks || null } };
}

async function log(db: DB, line: typeof actionLog.$inferInsert) {
  try {
    await db.insert(actionLog).values(line);
  } catch (err) {
    console.error("action_log write failed", line.action, err instanceof Error ? err.message : err);
  }
}

/** An owner sends the page for reading ("save"), or takes the waiting changes back ("withdraw"). */
export async function ownerProfile(db: DB, partnerId: string, wallet: string, raw: unknown): Promise<PartnerResult> {
  const who = await memberOf(db, partnerId, wallet);
  if (!who) return NOT_FOUND;
  const { me, partner } = who;
  if (me.role !== "owner") return refuse(403, "only an owner changes the page");
  const b = fields(raw);
  const state = partnerState(partner);
  if (state === null) return refuse(409, "this partner has not been activated yet");
  if (b.action === "withdraw") {
    const [row] = await db.update(partners).set({ pendingProfile: null }).where(and(eq(partners.id, partner.id))).returning({ id: partners.id });
    if (!row) return NOT_FOUND;
    await log(db, { actorWallet: me.wallet, actorName: me.name, action: "partner_profile_withdraw", objectType: "partner", objectId: partner.id });
    return { status: 200, body: { ok: true } };
  }
  if (b.action !== "save") return refuse(422, "choose save or withdraw");
  if (partner.pendingProfile && !partner.pendingProfile.refused) return refuse(409, "changes are already waiting. Take them back to change them.");
  const clean = await cleanProfile(b);
  if (!clean.ok) return refuse(422, clean.error);
  const pending: PartnerPendingProfile = { ...clean.value, sentBy: me.wallet, sentByName: me.name, sentAt: new Date().toISOString(), refused: null };
  await db.update(partners).set({ pendingProfile: pending }).where(eq(partners.id, partner.id));
  await log(db, { actorWallet: me.wallet, actorName: me.name, action: "partner_profile_update", objectType: "partner", objectId: partner.id, after: pending });
  return { status: 200, body: { ok: true } };
}

/** An admin publishes the waiting changes, or refuses them with a reason the owners read. */
export async function decideProfile(db: DB, partnerId: string, decision: "approve" | "refuse", by: { wallet: string | null; name: string | null }, reason: string): Promise<PartnerResult> {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(partners).where(eq(partners.id, partnerId)).for("update").limit(1);
    if (!p) return NOT_FOUND;
    const pending = p.pendingProfile;
    if (!pending || pending.refused) return refuse(409, "there is nothing waiting to be read");
    if (decision === "approve") {
      await tx.update(partners).set({ description: pending.description, website: pending.website, countries: pending.countries, checksText: pending.checksText, pendingProfile: null }).where(eq(partners.id, p.id));
    } else {
      await tx.update(partners).set({ pendingProfile: { ...pending, refused: { by: by.name, at: new Date().toISOString(), reason } } }).where(eq(partners.id, p.id));
    }
    return { status: 200, body: { ok: true } };
  });
}
