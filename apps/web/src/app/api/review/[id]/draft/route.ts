import { NextResponse } from "next/server";
import { and, desc, eq, lt, ne, sql } from "drizzle-orm";
import { impactSubmissions, reviewDrafts, users, verifications } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { requireActor, type Actor } from "../../../../../lib/validator-auth";
import { DRAFT_DAYS, isEmptyDraft, parseDraft } from "../../../../../lib/review-draft";

export const runtime = "nodejs";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

// Review draft of one impact (next version 2.1). Private: the author reads and writes their own; an admin also sees
// who else has a draft. Kept on our server only; no log line, no change to the impact. A draft is gone once a decision
// is made on the impact (by anyone), and after 90 days.

type Guard = { actor: Actor & { userId: string }; id: string } | { response: Response };

async function guard(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Guard> {
  const a = await requireActor(req);
  if ("response" in a) return a;
  // The shared access code names nobody, so a draft could not be tied to a person.
  if (!a.actor.userId) return { response: json({ error: "drafts need a personal validator sign-in" }, 409) };
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return { response: json({ error: "not found" }, 404) };
  return { actor: a.actor as Actor & { userId: string }, id };
}

/** Removes drafts that a decision has made stale: any draft of a decided impact, and drafts older than the last request for more proof. */
async function dropStale(db: Awaited<ReturnType<typeof getDb>>, id: string): Promise<{ exists: boolean }> {
  const [s] = await db.select({ status: impactSubmissions.status }).from(impactSubmissions).where(eq(impactSubmissions.id, id)).limit(1);
  if (!s) return { exists: false };
  if (s.status !== "pending_verification") {
    await db.delete(reviewDrafts).where(eq(reviewDrafts.submissionId, id));
    return { exists: true };
  }
  // Still waiting: only a request for more proof answers the drafts written before it. An approval that failed to
  // list also leaves a decision row while the impact waits; that draft is kept so the validator can try again.
  const [last] = await db
    .select({ at: verifications.createdAt })
    .from(verifications)
    .where(and(eq(verifications.submissionId, id), eq(verifications.decision, "request_info")))
    .orderBy(desc(verifications.createdAt))
    .limit(1);
  if (last) await db.delete(reviewDrafts).where(and(eq(reviewDrafts.submissionId, id), lt(reviewDrafts.updatedAt, last.at)));
  await db.delete(reviewDrafts).where(lt(reviewDrafts.updatedAt, new Date(Date.now() - DRAFT_DAYS * 86_400_000)));
  return { exists: true };
}

// GET /api/review/<id>/draft — { draft, savedAt, others } ; others (admins only): who else has a draft and when.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req, ctx);
  if ("response" in g) return g.response;
  const db = await getDb();
  if (!(await dropStale(db, g.id)).exists) return json({ error: "not found" }, 404);
  const [mine] = await db.select().from(reviewDrafts).where(and(eq(reviewDrafts.submissionId, g.id), eq(reviewDrafts.validatorId, g.actor.userId))).limit(1);
  let others: { by: string; savedAt: Date; draft: unknown }[] = [];
  if (g.actor.role === "admin") {
    const rows = await db
      .select({ name: users.displayName, wallet: users.walletAddress, updatedAt: reviewDrafts.updatedAt, content: reviewDrafts.content })
      .from(reviewDrafts)
      .innerJoin(users, eq(reviewDrafts.validatorId, users.id))
      .where(and(eq(reviewDrafts.submissionId, g.id), ne(reviewDrafts.validatorId, g.actor.userId)));
    others = rows.map((r) => ({ by: r.name ?? r.wallet.slice(0, 8), savedAt: r.updatedAt, draft: r.content }));
  }
  return json({ draft: mine?.content ?? null, savedAt: mine?.updatedAt ?? null, others });
}

// PUT /api/review/<id>/draft { ticks, level, esm, partnerId, reason, note } — save (an empty draft removes it).
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req, ctx);
  if ("response" in g) return g.response;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const p = parseDraft(raw);
  if (!p.ok) return json({ error: p.error }, 422);
  const db = await getDb();
  const [s] = await db.select({ status: impactSubmissions.status }).from(impactSubmissions).where(eq(impactSubmissions.id, g.id)).limit(1);
  if (!s) return json({ error: "not found" }, 404);
  if (s.status !== "pending_verification") return json({ error: "this impact already has a decision" }, 409);
  const mineWhere = and(eq(reviewDrafts.submissionId, g.id), eq(reviewDrafts.validatorId, g.actor.userId));
  if (isEmptyDraft(p.draft)) {
    await db.delete(reviewDrafts).where(mineWhere);
    return json({ ok: true, savedAt: null });
  }
  // The database clock, the same one that stamps decisions, so "older than the last request" compares like with like.
  const [row] = await db
    .insert(reviewDrafts)
    .values({ submissionId: g.id, validatorId: g.actor.userId, content: p.draft, updatedAt: sql`now()` })
    .onConflictDoUpdate({ target: [reviewDrafts.submissionId, reviewDrafts.validatorId], set: { content: p.draft, updatedAt: sql`now()` } })
    .returning({ updatedAt: reviewDrafts.updatedAt });
  return json({ ok: true, savedAt: row.updatedAt });
}

// DELETE /api/review/<id>/draft — the author drops their own draft (the page does this after a decision is sent).
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req, ctx);
  if ("response" in g) return g.response;
  const db = await getDb();
  await db.delete(reviewDrafts).where(and(eq(reviewDrafts.submissionId, g.id), eq(reviewDrafts.validatorId, g.actor.userId)));
  return json({ ok: true });
}
