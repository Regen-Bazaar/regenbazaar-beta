import { NextResponse } from "next/server";
import { getDb } from "../../../lib/db";
import { clientIp, rateLimit } from "../../../lib/rate-limit";
import { HOLDING_ID, PhotoRefused, storeHoldingPhoto, sweepMedia } from "../../../lib/media";
import { PHOTO_LIMITS, PHOTO_TEXT } from "../../../lib/media-limits";

export const runtime = "nodejs";

const PER_IP_PER_HOUR = 60;
const GLOBAL_PER_HOUR = 600;
const REFUSAL: Record<PhotoRefused["reason"], string> = {
  too_large: PHOTO_TEXT.tooLarge,
  wrong_type: PHOTO_TEXT.wrongType,
  too_many: PHOTO_TEXT.tooMany,
  unreadable: PHOTO_TEXT.unreadable,
  storage_full: "our photo storage is full for now; add the photo as a link",
};

// POST /api/media (multipart: file, holding) — public. One photo of a draft goes into the holding area: checked by
// its bytes and size, stored under our own name, never public from here. `holding` is the draft's number, known
// only to the creator's browser; it is what later lets that browser see, remove and attach the photo.
export async function POST(req: Request) {
  if (!rateLimit(`media:${clientIp(req)}`, PER_IP_PER_HOUR, 3_600_000) || !rateLimit("media:all", GLOBAL_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ error: "too many uploads, please try again later", reason: "limited" }, { status: 429 });
  }
  // Refuse an oversized body before reading it (multipart adds a little on top of the file).
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > PHOTO_LIMITS.maxBytes + 64 * 1024) return NextResponse.json({ error: PHOTO_TEXT.tooLarge, reason: "too_large" }, { status: 413 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "the upload did not arrive whole", reason: "broken" }, { status: 400 });
  }
  const holding = form.get("holding");
  const file = form.get("file");
  if (typeof holding !== "string" || !HOLDING_ID.test(holding)) return NextResponse.json({ error: "holding is not valid", reason: "broken" }, { status: 422 });
  if (!(file instanceof Blob)) return NextResponse.json({ error: "file is required", reason: "broken" }, { status: 422 });
  if (file.size > PHOTO_LIMITS.maxBytes) return NextResponse.json({ error: PHOTO_TEXT.tooLarge, reason: "too_large" }, { status: 413 });

  const db = await getDb();
  try {
    const stored = await storeHoldingPhoto(db, holding, Buffer.from(await file.arrayBuffer()));
    void sweepMedia(db).catch(() => undefined);
    return NextResponse.json(stored, { status: 201 });
  } catch (e) {
    if (e instanceof PhotoRefused) return NextResponse.json({ error: REFUSAL[e.reason], reason: e.reason }, { status: e.status });
    return NextResponse.json({ error: "the photo could not be saved", reason: "failed" }, { status: 500 });
  }
}
