import { NextResponse } from "next/server";
import { processSubmission, createDeepSeekExtractor, llmConfigured, moderate } from "@rb/pipeline";
import { impactSubmissions, organizations } from "@rb/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getAddress } from "viem";
import type { DB } from "@rb/db";
import { getDb } from "../../../lib/db";
import { authenticate, consumeNonce, readCookie, sameOrigin } from "../../../lib/validator-auth";
import { NOT_SIGNED, readSignedReport } from "../../../lib/signed-report";
import { clientIp, rateLimit } from "../../../lib/rate-limit";
import { findDuplicates } from "../../../lib/duplicates";
import { getNetwork, NETWORK_COOKIE } from "../../../lib/networks";
import { esmSuggestionFor } from "../../../lib/esm-layers";
import { createRunRecorder } from "../../../lib/ai-runs";
import { publicLocation } from "../../../lib/place";
import { attachPhotos } from "../../../lib/media";
import { notHidden } from "../../../lib/hidden-impacts";
import { claimRefusal } from "../../../lib/partner-claim";

export const runtime = "nodejs";

const PUBLIC_STATUSES = ["verified", "tokenized"];
const PER_IP_PER_HOUR = 5;
const GLOBAL_PER_HOUR = 60;

// An organisation is identified by its payout wallet (the address paid on every sale). The wallet is the one that
// signed the report, so it is proven: a new wallet creates an unverified org; an existing wallet reuses its org
// (name is not overwritten).
async function findOrCreateOrg(db: DB, name: string, wallet: `0x${string}`): Promise<string> {
  const [existing] = await db
    .select()
    .from(organizations)
    .where(sql`lower(${organizations.walletAddress}) = ${wallet.toLowerCase()}`)
    .limit(1);
  if (existing) return existing.id;
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "org";
  const [created] = await db
    .insert(organizations)
    .values({ walletAddress: wallet, name, slug: `${base}-${wallet.slice(2, 8).toLowerCase()}`, verified: false })
    .returning({ id: organizations.id });
  return created.id;
}

// GET /api/submissions?status=pending_verification — list submissions (newest first).
// Public callers only see approved reports; the pending queue and other statuses are admin-only.
export async function GET(req: Request) {
  const db = await getDb();
  const status = new URL(req.url).searchParams.get("status");
  const admin = (await authenticate(req)) !== null;
  if (!admin && status && !PUBLIC_STATUSES.includes(status)) {
    return NextResponse.json({ error: "validator access required" }, { status: 401 });
  }
  const rows = await db
    .select()
    .from(impactSubmissions)
    .where(
      status
        ? eq(impactSubmissions.status, status as never)
        : admin
          ? undefined
          : and(inArray(impactSubmissions.status, PUBLIC_STATUSES as never[]), notHidden()),
    )
    .orderBy(desc(impactSubmissions.createdAt))
    .limit(100);
  // Public callers get the place rounded to about one kilometre; exact coordinates stay with validators.
  // The signed report text is never public either (it holds the exact place); the signature and wallet are. The
  // creator's claim is not public: an unconfirmed one must not borrow a partner's name.
  if (!admin) return NextResponse.json(rows.map(({ submitReport: _private, claimedPartnerId: _claim, ...r }) => ({ ...r, location: publicLocation(r.location) })));
  // Validators also get double-counting hints against everything already submitted, and who gets paid.
  const all = await db.select().from(impactSubmissions).orderBy(desc(impactSubmissions.createdAt)).limit(2000);
  const orgIds = [...new Set(rows.map((r) => r.orgId))];
  const orgs = orgIds.length
    ? await db
        .select({ id: organizations.id, name: organizations.name, wallet: organizations.walletAddress, verified: organizations.verified })
        .from(organizations)
        .where(inArray(organizations.id, orgIds))
    : [];
  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const esm = await Promise.all(rows.map((r) => (r.methodologyVersion === "v0.2" ? esmSuggestionFor(r.location) : null)));
  return NextResponse.json(
    rows.map((r, i) => ({
      ...r,
      org: orgById.get(r.orgId) ?? null,
      possibleDuplicates: findDuplicates(r, all),
      esmSuggestion: esm[i],
    })),
  );
}

// POST /api/submissions — extract -> deterministically score -> persist into the verification queue.
export async function POST(req: Request) {
  if (!rateLimit(`sub:${clientIp(req)}`, PER_IP_PER_HOUR, 3_600_000) || !rateLimit("sub:all", GLOBAL_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ error: "too many submissions, please try again later" }, { status: 429 });
  }
  // Sending needs the payout wallet's signature (POST { report, message, signature }): `report` is the report as
  // JSON text, and the signed message names its hash, so the wallet signed exactly what is read here. The payout
  // wallet is the signer, never a typed address: nobody can send a report paid to a wallet they do not hold, or
  // into another creator's organisation.
  if (!sameOrigin(req)) return NextResponse.json({ error: NOT_SIGNED }, { status: 403 });
  // One report, one network: the report is listed only on the network selected when it was submitted, and the
  // signature names that network (the same cookie currentNetwork() reads).
  const chainId = getNetwork(readCookie(req, NETWORK_COOKIE) ?? undefined).chain.id;
  const read = await readSignedReport(req, chainId);
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: read.status });
  const { signed, report, message, signature } = read;
  const { title, description, orgName, domain, context, location, proofLinks, registry, cost, photos, mediaUris, actions } = read.body;
  if (!orgName) return NextResponse.json({ error: "a name is required: yours or your organisation's" }, { status: 422 });
  const payoutWallet = getAddress(signed.wallet);
  const { claimedPartnerId } = read.body;
  if (claimedPartnerId) {
    const refused = await claimRefusal(await getDb(), claimedPartnerId, chainId);
    if (refused) return NextResponse.json({ error: refused }, { status: 422 });
  }

  // Used once: a signature cannot send the same report twice. Spent only after every field check.
  if (!(await consumeNonce(signed.nonce))) return NextResponse.json({ error: "this signature was already used or has expired; sign it again" }, { status: 401 });

  const recorder = createRunRecorder();
  const verdict = await moderate([`Organisation: ${orgName}`, `Title: ${title}`, description, ...mediaUris, ...proofLinks].join("\n"), { onRun: recorder.onRun });
  if (!verdict.allowed) {
    await recorder.flush(await getDb(), null);
    return NextResponse.json(
      { error: `submission rejected by content check (${verdict.category}). Please describe real-world impact only.` },
      { status: 422 },
    );
  }

  const db = await getDb();
  const orgId = await findOrCreateOrg(db, orgName, payoutWallet);
  const extractor = llmConfigured() ? createDeepSeekExtractor({ onRun: recorder.onRun }) : undefined;

  try {
    const { submission, iv } = await processSubmission(
      db,
      {
        orgId,
        title,
        description,
        domain,
        context,
        mediaUris,
        chainId,
        location,
        proofLinks,
        registry,
        cost,
        declaredActions: actions,
        signed: { wallet: signed.wallet, report, message, signature },
        claimedPartnerId,
      },
      { extractor },
    );
    await recorder.flush(db, submission.id);
    // A photo that fails to attach never loses the submission: the creator sees the count and the validator the rest.
    const photosAttached = photos ? await attachPhotos(db, submission.id, photos).catch(() => 0) : 0;
    return NextResponse.json(
      {
        id: submission.id,
        photos: photosAttached,
        status: submission.status,
        methodologyVersion: submission.methodologyVersion,
        impactValue: iv.impactValue,
        domainScores: "domainScores" in iv ? iv.domainScores : undefined,
        flags: "flags" in iv ? iv.flags : undefined,
        frameworkTags: iv.frameworkTags,
      },
      { status: 201 },
    );
  } catch {
    await recorder.flush(db, null);
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}
