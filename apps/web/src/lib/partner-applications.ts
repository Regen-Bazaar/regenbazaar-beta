// Applications to become a partner (partner programme step 7). Server only. An application creates no partner record:
// an admin does, by inviting. What an applicant reads back is their own; the list is for admins.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { partnerApplications, partnerInvites, partnerMembers, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { checkApplication, type ApplicationFields } from "./partner-application-form";
import type { Actor } from "./validator-auth";
import { logAction } from "./action-log";

export type ApplicationStatus = "new" | "in_review" | "declined" | "offered";
const OPEN: ApplicationStatus[] = ["new", "in_review"];
export const REASON_MIN = 10;
export const REASON_MAX = 600;

type Row = typeof partnerApplications.$inferSelect;

const fieldsOf = (r: Row): ApplicationFields => ({
  name: r.name,
  website: r.website,
  contact: r.contact,
  domains: Array.isArray(r.domains) ? (r.domains as string[]) : [],
  whoDoes: r.whoDoes,
  countries: r.countries,
  volume: r.volume,
  recordUrl: r.recordUrl,
  recordCheck: r.recordCheck,
});

export interface MyApplication {
  status: ApplicationStatus;
  sentAt: string;
  decidedAt: string | null; // when it was declined or offered
  reason: string | null;
  linkUntil: string | null; // offered: until when the invitation link works
  open: boolean; // a new one cannot be sent
  fields: ApplicationFields;
}

export interface ApplicantState {
  member: { name: string } | null;
  application: MyApplication | null;
}

/** The partner whose team this wallet is in, if any. */
async function teamOf(db: DB, wallet: string): Promise<{ name: string } | null> {
  const [m] = await db
    .select({ name: partners.name })
    .from(partnerMembers)
    .innerJoin(partners, eq(partnerMembers.partnerId, partners.id))
    .where(and(eq(partnerMembers.wallet, wallet.toLowerCase()), isNull(partnerMembers.removedAt)))
    .orderBy(asc(partnerMembers.addedAt))
    .limit(1);
  return m ?? null;
}

async function latestOf(db: DB, wallet: string): Promise<MyApplication | null> {
  const [r] = await db.select().from(partnerApplications).where(eq(partnerApplications.wallet, wallet.toLowerCase())).orderBy(desc(partnerApplications.createdAt)).limit(1);
  if (!r) return null;
  const status = r.status as ApplicationStatus;
  let linkUntil: Date | null = null;
  let inProgress = false;
  if (status === "offered" && r.partnerId) {
    const [p] = await db.select({ status: partners.status }).from(partners).where(eq(partners.id, r.partnerId)).limit(1);
    const [invite] = await db.select().from(partnerInvites).where(eq(partnerInvites.partnerId, r.partnerId)).orderBy(desc(partnerInvites.createdAt)).limit(1);
    linkUntil = invite && !invite.usedAt && !invite.revokedAt && invite.expiresAt > new Date() ? invite.expiresAt : null;
    // A link that ended unused holds nobody back: they may apply again.
    inProgress = p?.status === "accepted" || (p?.status === "invited" && !!linkUntil);
  }
  const answered = status === "declined" || status === "offered";
  return {
    status,
    sentAt: r.createdAt.toISOString(),
    decidedAt: answered && r.decidedAt ? r.decidedAt.toISOString() : null,
    reason: status === "declined" ? r.reason : null,
    linkUntil: linkUntil?.toISOString() ?? null,
    open: OPEN.includes(status) || inProgress,
    fields: fieldsOf(r),
  };
}

export async function applicantState(db: DB, wallet: string): Promise<ApplicantState> {
  return { member: await teamOf(db, wallet), application: await latestOf(db, wallet) };
}

export type SendResult = { status: number; body: Record<string, unknown> };

/** `allowed` is the content check, run over what the applicant wrote about the work. The contact is not sent to it. */
export async function sendApplication(db: DB, wallet: string, raw: unknown, allowed: (text: string) => Promise<boolean>): Promise<SendResult> {
  const refuse = (status: number, code: string, error: string, more: Record<string, unknown> = {}) => ({ status, body: { code, error, ...more } });
  const team = await teamOf(db, wallet);
  if (team) return refuse(409, "member", `This wallet is in the team of ${team.name}.`);
  if ((await latestOf(db, wallet))?.open) return refuse(409, "open", "One wallet can have one open application.");
  const { fields, errors } = checkApplication(raw);
  if (Object.keys(errors).length) return refuse(422, "fields", "Some fields need a change.", { errors });
  const text = [`Organisation: ${fields.name}`, fields.website, `Who does the work: ${fields.whoDoes}`, `Countries: ${fields.countries}`, `Volume: ${fields.volume}`, fields.recordUrl, `Who checks the record: ${fields.recordCheck}`].join("\n");
  if (!(await allowed(text))) return refuse(422, "content", "The text did not pass our content check.");
  const [made] = await db
    .insert(partnerApplications)
    .values({ wallet: wallet.toLowerCase(), ...fields })
    .onConflictDoNothing()
    .returning({ id: partnerApplications.id });
  if (!made) return refuse(409, "open", "One wallet can have one open application.");
  return { status: 201, body: { ok: true } };
}

export interface AdminApplication extends ApplicationFields {
  id: string;
  wallet: string;
  status: ApplicationStatus;
  sentAt: string;
  decidedAt: string | null;
  by: string | null; // who reads or answered it
  reason: string | null;
  partnerId: string | null;
}

const forAdmin = (r: Row): AdminApplication => ({
  ...fieldsOf(r),
  id: r.id,
  wallet: r.wallet,
  status: r.status as ApplicationStatus,
  sentAt: r.createdAt.toISOString(),
  decidedAt: r.status === "declined" || r.status === "offered" ? (r.decidedAt?.toISOString() ?? null) : null,
  by: r.decidedByName,
  reason: r.reason,
  partnerId: r.partnerId,
});

/** Open ones first, oldest first; then the answered, newest first. For admins only: it holds the contacts. */
export async function listApplications(db: DB): Promise<AdminApplication[]> {
  const open = await db.select().from(partnerApplications).where(inArray(partnerApplications.status, OPEN)).orderBy(asc(partnerApplications.createdAt)).limit(200);
  const done = await db.select().from(partnerApplications).where(inArray(partnerApplications.status, ["declined", "offered"])).orderBy(desc(partnerApplications.decidedAt)).limit(100);
  return [...open, ...done].map(forAdmin);
}

const who = (actor: Actor) => ({ decidedBy: actor.wallet?.toLowerCase() ?? null, decidedByName: actor.name });

/** An admin opened it: the others see who is reading. */
export async function markRead(db: DB, id: string, actor: Actor): Promise<void> {
  await db.update(partnerApplications).set({ status: "in_review", ...who(actor) }).where(and(eq(partnerApplications.id, id), eq(partnerApplications.status, "new")));
}

export async function declineApplication(db: DB, id: string, actor: Actor, reason: string): Promise<boolean> {
  const [r] = await db
    .update(partnerApplications)
    .set({ status: "declined", reason, decidedAt: new Date(), ...who(actor) })
    .where(and(eq(partnerApplications.id, id), inArray(partnerApplications.status, OPEN)))
    .returning({ id: partnerApplications.id, name: partnerApplications.name });
  if (!r) return false;
  await logAction(db, actor, { action: "application_decide", objectType: "application", objectId: r.id, after: { name: r.name, status: "declined", reason } });
  return true;
}

export async function isOpenApplication(db: DB, id: string): Promise<boolean> {
  const [r] = await db.select({ id: partnerApplications.id }).from(partnerApplications).where(and(eq(partnerApplications.id, id), inArray(partnerApplications.status, OPEN))).limit(1);
  return !!r;
}

/** The invitation made from an application. False when it was answered meanwhile. */
export async function markOffered(db: Pick<DB, "update">, id: string, actor: Actor, partnerId: string): Promise<boolean> {
  const [r] = await db
    .update(partnerApplications)
    .set({ status: "offered", partnerId, decidedAt: new Date(), ...who(actor) })
    .where(and(eq(partnerApplications.id, id), inArray(partnerApplications.status, OPEN)))
    .returning({ id: partnerApplications.id });
  return !!r;
}
