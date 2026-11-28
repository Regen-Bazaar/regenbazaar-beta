import { NextResponse } from "next/server";
import { getDb } from "../../../../../lib/db";
import { requireActor } from "../../../../../lib/validator-auth";
import { photoFor } from "../../../../../lib/media";

export const runtime = "nodejs";

// GET /api/media/<id>/original — validators only: the file as the creator sent it, with its camera data. Sent as a
// download, never shown inline, so a crafted file cannot run in our origin.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireActor(req);
  if ("response" in a) return a.response;
  const { id } = await ctx.params;
  const found = await photoFor(await getDb(), id, { validator: true }, "original");
  if (!found) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new NextResponse(new Uint8Array(found.data), {
    headers: {
      "content-type": found.mime,
      "content-disposition": `attachment; filename="${found.row.originalFile}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
