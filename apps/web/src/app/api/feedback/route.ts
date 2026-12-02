import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { moderate } from "@rb/pipeline";
import { feedback } from "@rb/db/schema";
import { getDb } from "../../../lib/db";
import { clientIp, rateLimit } from "../../../lib/rate-limit";
import { requireActor, sameOrigin } from "../../../lib/validator-auth";
import { currentNetwork } from "../../../lib/network-server";
import { FEEDBACK_GLOBAL_PER_HOUR, FEEDBACK_PER_IP_PER_HOUR, parseFeedback } from "../../../lib/feedback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/feedback { topic, text, page, contact? } — public form, limited per address and hour, content-checked.
// Stored privately. The server adds the selected network and the time; nothing about the wallet is read or kept.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "refused" }, { status: 403 });
  if (!rateLimit(`fb:${clientIp(req)}`, FEEDBACK_PER_IP_PER_HOUR, 3_600_000) || !rateLimit("fb:all", FEEDBACK_GLOBAL_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ error: "Too many messages for now. Try again in an hour, or ask in the community chat." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const parsed = parseFeedback(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
  const verdict = await moderate(parsed.value.text);
  if (!verdict.allowed) return NextResponse.json({ error: "This text could not be accepted. Ask in the community chat instead." }, { status: 422 });
  const db = await getDb();
  const network = (await currentNetwork()).key;
  await db.insert(feedback).values({ ...parsed.value, network });
  return NextResponse.json({ ok: true });
}

// GET /api/feedback — admins only: the newest 200 messages.
export async function GET(req: Request) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const db = await getDb();
  const rows = await db.select().from(feedback).orderBy(desc(feedback.createdAt)).limit(200);
  return NextResponse.json(rows, { headers: { "cache-control": "no-store" } });
}
