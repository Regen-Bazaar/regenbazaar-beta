import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { authenticate, requireActor } from "../../../../lib/validator-auth";
import { logAction } from "../../../../lib/action-log";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { HOLDING_ID, MEDIA_ID, photoFor, removeHoldingPhoto, setPhotoHidden } from "../../../../lib/media";

export const runtime = "nodejs";

const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

// GET /api/media/<id>[?h=<holding>] — the public copy of one photo (smaller, no camera data). Served to the browser
// that holds the draft, to a signed-in validator, and to everyone only once the impact is approved and the photo
// is not hidden. Anything else answers "not found", the same as a photo that does not exist.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const h = new URL(req.url).searchParams.get("h");
  const holding = h && HOLDING_ID.test(h) ? h : null;
  const found = await photoFor(await getDb(), id, { holding, validator: (await authenticate(req)) !== null }, "public");
  if (!found) return notFound();
  return new NextResponse(new Uint8Array(found.data), {
    headers: {
      "content-type": "image/jpeg",
      "x-content-type-options": "nosniff",
      "cache-control": found.access === "public" ? "public, max-age=300" : "private, no-store",
    },
  });
}

// DELETE /api/media/<id> { holding } — the creator removes a photo from their draft. Works only while the photo is
// still in that draft's holding area.
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!rateLimit(`mediadel:${clientIp(req)}`, 120, 3_600_000)) return NextResponse.json({ error: "too many requests" }, { status: 429 });
  const { id } = await ctx.params;
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    // handled below
  }
  if (!MEDIA_ID.test(id) || typeof body.holding !== "string" || !HOLDING_ID.test(body.holding)) return notFound();
  return (await removeHoldingPhoto(await getDb(), body.holding, id)) ? NextResponse.json({ removed: true }) : notFound();
}

// PATCH /api/media/<id> { hidden } — validators only: hide a photo at once (or show it again). A hidden photo
// answers "not found" to the public. Written to the action log.
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req);
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    // handled below
  }
  if (!MEDIA_ID.test(id) || typeof body.hidden !== "boolean") return NextResponse.json({ error: "hidden must be true or false" }, { status: 422 });
  const db = await getDb();
  const by = a.actor.name ?? a.actor.wallet ?? "shared access code";
  const row = await setPhotoHidden(db, id, body.hidden, by);
  if (!row) return notFound();
  await logAction(db, a.actor, { action: body.hidden ? "photo_hide" : "photo_show", objectType: "impact", objectId: row.submissionId, after: { photo: id, hidden: body.hidden } });
  return NextResponse.json({ id, hidden: body.hidden });
}
