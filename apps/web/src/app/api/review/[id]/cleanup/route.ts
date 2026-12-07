import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { impactSubmissions, organizations } from "@rb/db/schema";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { rateLimit } from "../../../../../lib/rate-limit";
import { isUuid } from "../../../../../lib/uuid";
import { checkCleanupSale, cleanupFlags, otherCleanups, parseCleanupRef } from "../../../../../lib/decleanup/single-sale";
import { CLEANUP_SOURCES } from "../../../../../lib/decleanup/sources";

export const runtime = "nodejs";

// GET /api/review/<impact>/cleanup?source=&id= — what the validator sees before approving a DeCleanup cleanup:
// the record as read from its chain, whether it would be accepted, and the things to look at. Validators only.
// Writes nothing. The exact place of the cleanup is never returned.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req);
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const url = new URL(req.url);
  const ref = parseCleanupRef({ source: url.searchParams.get("source"), id: url.searchParams.get("id") });
  if (!ref) return NextResponse.json({ error: "choose the chain and type the cleanup number (digits only)" }, { status: 422 });
  const db = await getDb();
  const [s] = await db
    .select({ id: impactSubmissions.id, submittedBy: impactSubmissions.submittedBy, chainId: impactSubmissions.chainId, payoutWallet: organizations.walletAddress })
    .from(impactSubmissions)
    .innerJoin(organizations, eq(organizations.id, impactSubmissions.orgId))
    .where(eq(impactSubmissions.id, id))
    .limit(1);
  if (!s) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!rateLimit(`cleanup:${a.actor.userId ?? "shared"}`, 30, 60_000)) {
    return NextResponse.json({ error: "too many checks, wait a minute" }, { status: 429 });
  }

  const checked = await checkCleanupSale(db, s, ref);
  const c = checked.cleanup;
  if (!c) return NextResponse.json({ error: checked.ok ? "not read" : checked.error }, { status: checked.ok ? 500 : checked.status });
  const source = CLEANUP_SOURCES[c.source];
  return NextResponse.json({
    accepted: checked.ok,
    problem: checked.ok ? null : checked.error,
    ownership: checked.ok ? checked.ownership : null,
    name: `${source.chainName} #${c.submissionId}`,
    status: c.status,
    submitter: c.submitter,
    approvedAt: c.approvedAt,
    cleanupDate: c.cleanupDate ?? null,
    reportedWeightKg: c.reportedWeightKg ?? null,
    bags: c.bags ?? null,
    areaM2: c.areaM2 ?? null,
    siteType: c.siteType ?? null,
    photos: [
      { label: "Before", cid: c.beforePhotoCid },
      { label: "After", cid: c.afterPhotoCid },
      { label: "Recyclables", cid: c.recyclablesPhotoCid },
    ].filter((p) => /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,100})$/.test(p.cid)),
    contractUrl: `${source.explorer}/address/${source.contract}`,
    flags: cleanupFlags(c, await otherCleanups()),
  });
}
