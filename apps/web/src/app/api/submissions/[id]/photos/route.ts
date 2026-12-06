import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { authenticate } from "../../../../../lib/validator-auth";
import { photosOf } from "../../../../../lib/media";
import { isUuid } from "../../../../../lib/uuid";

export const runtime = "nodejs";

// GET /api/submissions/<id>/photos — the creator's photos of one impact, in the creator's order. The public gets
// ids and the cover mark of visible photos, and only after a validator approved the impact (the files come from
// /api/media/<id>). A signed-in validator also gets the date, place and device read from each file, and hidden photos.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const validator = (await authenticate(req)) !== null;
  return NextResponse.json({ photos: await photosOf(await getDb(), id, validator) }, { headers: { "cache-control": validator ? "private, no-store" : "public, max-age=60" } });
}
