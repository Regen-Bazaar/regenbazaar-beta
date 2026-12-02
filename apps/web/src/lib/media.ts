// Photos from creators, server side. A stranger's file is checked by its bytes and size, stored under a name we
// choose and never run. Two copies: the original stays private (validators only); the public copy is smaller and
// carries no camera data. Nothing here goes to the chain or to IPFS.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { impactSubmissions, media } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { PHOTO_LIMITS, sniffPhotoType, type PhotoType } from "./media-limits";

// In the container the folder is a volume (deploy/docker-compose.yml). Outside it, a scratch folder keeps development working.
export const MEDIA_DIR = process.env.MEDIA_DIR || (process.env.NODE_ENV === "production" ? "/data/media" : join(tmpdir(), "rb-media"));
/** All originals and copies together; uploads stop above it so the shared disk cannot fill up. */
export const MEDIA_TOTAL_CAP_BYTES = Number(process.env.MEDIA_TOTAL_CAP_GB || 8) * 1024 ** 3;
const PUBLIC_MAX_SIDE = 1600;
const MAX_PIXELS = 60_000_000;
// A HEIC file is unpacked to raw pixels in memory (4 bytes each) before the image library sees it.
const MAX_HEIC_PIXELS = 26_000_000;
const EXT: Record<PhotoType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/webp": "webp" };
const FILE_NAME = /^[0-9a-f-]{36}\.(jpg|png|heic|webp)$/;
export const HOLDING_ID = /^[A-Za-z0-9-]{16,64}$/;
export const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PhotoRefused extends Error {
  constructor(
    public reason: "too_large" | "wrong_type" | "too_many" | "unreadable" | "storage_full",
    public status: number,
  ) {
    super(reason);
  }
}

export function mediaPath(kind: "originals" | "public", file: string): string {
  if (!FILE_NAME.test(file)) throw new Error("bad media file name");
  return join(MEDIA_DIR, kind, file);
}

export interface CameraData {
  takenAt: Date | null;
  lat: number | null;
  lon: number | null;
  device: string | null;
}

/** Date, place and device model the camera wrote into the file. Read by code, never by AI. */
export async function readCameraData(buf: Buffer): Promise<CameraData> {
  const none: CameraData = { takenAt: null, lat: null, lon: null, device: null };
  try {
    const exifr = (await import("exifr")).default;
    const t = (await exifr.parse(buf, { gps: true, pick: ["DateTimeOriginal", "CreateDate", "Make", "Model", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef"] })) as Record<string, unknown> | undefined;
    if (!t) return none;
    const when = t.DateTimeOriginal ?? t.CreateDate;
    const takenAt = when instanceof Date && !Number.isNaN(when.getTime()) && when.getFullYear() > 1990 && when.getTime() < Date.now() + 86_400_000 ? when : null;
    const coord = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max ? Math.round(v * 1e6) / 1e6 : null);
    const lat = coord(t.latitude, 90);
    const lon = coord(t.longitude, 180);
    const words = [t.Make, t.Model].filter((x): x is string => typeof x === "string").map((x) => x.replace(/[^\x20-\x7e]/g, "").trim());
    const device = [...new Set(words)].join(" ").slice(0, 80) || null;
    return { takenAt, lat: lat !== null && lon !== null ? lat : null, lon: lat !== null && lon !== null ? lon : null, device };
  } catch {
    return none;
  }
}

/** The public copy: turned upright, at most 1600 px on the long side, JPEG, with every piece of camera data removed. */
export async function makePublicCopy(buf: Buffer, type: PhotoType): Promise<{ data: Buffer; width: number; height: number }> {
  const sharp = (await import("sharp")).default;
  let img;
  if (type === "image/heic") {
    // The image library's own build does not read phone HEIC files; a WebAssembly decoder turns them into pixels first.
    const decode = (await import("heic-decode")).default as (o: { buffer: Uint8Array }) => Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
    const raw = await decode({ buffer: buf });
    if (raw.width * raw.height > MAX_HEIC_PIXELS) throw new Error("too many pixels");
    img = sharp(Buffer.from(raw.data.buffer, raw.data.byteOffset, raw.data.byteLength), { raw: { width: raw.width, height: raw.height, channels: 4 } });
  } else {
    img = sharp(buf, { failOn: "error", limitInputPixels: MAX_PIXELS }).rotate();
  }
  const out = await img
    .resize({ width: PUBLIC_MAX_SIDE, height: PUBLIC_MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height };
}

// One photo is worked on at a time: the web container has little memory and a phone photo unpacks to tens of megabytes.
let chain: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => undefined);
  return run;
}

export interface StoredPhoto {
  id: string;
  takenAt: string | null;
  hasPlace: boolean;
}

/** Check, store and record one uploaded file in the holding area of a draft. Throws PhotoRefused with the reason. */
export async function storeHoldingPhoto(db: DB, holdingId: string, buf: Buffer): Promise<StoredPhoto> {
  if (buf.length > PHOTO_LIMITS.maxBytes) throw new PhotoRefused("too_large", 413);
  const type = sniffPhotoType(buf.subarray(0, 16));
  if (!type) throw new PhotoRefused("wrong_type", 415);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(media).where(eq(media.holdingId, holdingId));
  if (n >= PHOTO_LIMITS.maxPhotos) throw new PhotoRefused("too_many", 409);
  const [{ total }] = await db.select({ total: sql<string>`coalesce(sum(${media.bytes}), 0)::text` }).from(media);
  if (Number(total) + buf.length > MEDIA_TOTAL_CAP_BYTES) throw new PhotoRefused("storage_full", 507);

  return oneAtATime(async () => {
    let copy;
    try {
      copy = await makePublicCopy(buf, type);
    } catch {
      throw new PhotoRefused("unreadable", 422);
    }
    const camera = await readCameraData(buf);
    const id = randomUUID();
    const originalFile = `${id}.${EXT[type]}`;
    const publicFile = `${id}.jpg`;
    await mkdir(join(MEDIA_DIR, "originals"), { recursive: true, mode: 0o700 });
    await mkdir(join(MEDIA_DIR, "public"), { recursive: true, mode: 0o700 });
    await writeFile(mediaPath("originals", originalFile), buf, { flag: "wx", mode: 0o600 });
    await writeFile(mediaPath("public", publicFile), copy.data, { flag: "wx", mode: 0o600 });
    try {
      await db.insert(media).values({
        id,
        holdingId,
        originalFile,
        publicFile,
        mime: type,
        bytes: buf.length + copy.data.length,
        width: copy.width,
        height: copy.height,
        takenAt: camera.takenAt,
        lat: camera.lat === null ? null : String(camera.lat),
        lon: camera.lon === null ? null : String(camera.lon),
        device: camera.device,
      });
    } catch (e) {
      await removeFiles([{ originalFile, publicFile }]);
      throw e;
    }
    return { id, takenAt: camera.takenAt ? camera.takenAt.toISOString() : null, hasPlace: camera.lat !== null };
  });
}

async function removeFiles(rows: { originalFile: string; publicFile: string }[]) {
  for (const r of rows) {
    for (const [kind, file] of [["originals", r.originalFile], ["public", r.publicFile]] as const) {
      try {
        await unlink(mediaPath(kind, file));
      } catch {
        // already gone
      }
    }
  }
}

/** The creator removes a photo from a draft. Only a photo still in that draft's holding area can be removed this way. */
export async function removeHoldingPhoto(db: DB, holdingId: string, id: string): Promise<boolean> {
  const rows = await db.delete(media).where(and(eq(media.id, id), eq(media.holdingId, holdingId), isNull(media.submissionId))).returning({ originalFile: media.originalFile, publicFile: media.publicFile });
  await removeFiles(rows);
  return rows.length > 0;
}

export interface PhotoAttach {
  holding: string;
  ids: string[]; // in the creator's order; the first is the cover unless `cover` names another
  cover?: string;
  consent: boolean;
}

/** The `photos` part of the submit request. Photos without the creator's confirmation are an error, not a silent drop. */
export function parsePhotoAttach(raw: unknown): { ok: true; value: PhotoAttach | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "photos must be an object" };
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.ids) || r.ids.some((x) => typeof x !== "string" || !MEDIA_ID.test(x))) return { ok: false, error: "photos.ids must be a list of photo ids" };
  const ids = [...new Set(r.ids as string[])];
  if (ids.length === 0) return { ok: true, value: null };
  if (ids.length > PHOTO_LIMITS.maxPhotos) return { ok: false, error: `at most ${PHOTO_LIMITS.maxPhotos} photos` };
  if (typeof r.holding !== "string" || !HOLDING_ID.test(r.holding)) return { ok: false, error: "photos.holding is not valid" };
  if (r.consent !== true) return { ok: false, error: "confirm that you may publish the photos and that the people shown agreed" };
  const cover = typeof r.cover === "string" && ids.includes(r.cover) ? r.cover : ids[0];
  return { ok: true, value: { holding: r.holding, ids, cover, consent: true } };
}

/** Move a draft's photos from the holding area to the impact. Returns how many were attached. */
export async function attachPhotos(db: DB, submissionId: string, p: PhotoAttach): Promise<number> {
  let n = 0;
  for (const [position, id] of p.ids.entries()) {
    const rows = await db
      .update(media)
      .set({ submissionId, holdingId: null, position, isCover: id === p.cover, consent: true })
      .where(and(eq(media.id, id), eq(media.holdingId, p.holding), isNull(media.submissionId)))
      .returning({ id: media.id });
    n += rows.length;
  }
  return n;
}

const PUBLIC_STATUSES = ["verified", "tokenized"];

export type PhotoAccess = "holder" | "validator" | "public";

/**
 * The file to serve for one photo, or null. The public copy is served to the browser that holds the draft, to a
 * signed-in validator, and to everyone only after a validator approved the impact and while the photo is not hidden.
 * The original is served to validators only.
 */
export async function photoFor(db: DB, id: string, who: { holding?: string | null; validator: boolean }, want: "public" | "original") {
  if (!MEDIA_ID.test(id)) return null;
  const [row] = await db.select().from(media).where(eq(media.id, id)).limit(1);
  if (!row) return null;
  let access: PhotoAccess | null = null;
  if (who.validator) access = "validator";
  else if (row.holdingId && who.holding && row.holdingId === who.holding) access = "holder";
  else if (row.submissionId && !row.hidden) {
    const [s] = await db.select({ status: impactSubmissions.status }).from(impactSubmissions).where(eq(impactSubmissions.id, row.submissionId)).limit(1);
    if (s && PUBLIC_STATUSES.includes(s.status)) access = "public";
  }
  if (!access) return null;
  if (want === "original" && access !== "validator") return null;
  try {
    const data = await readFile(mediaPath(want === "original" ? "originals" : "public", want === "original" ? row.originalFile : row.publicFile));
    return { data, mime: want === "original" ? row.mime : "image/jpeg", access, row };
  } catch {
    return null;
  }
}

/** A validator hides a photo at once, or shows it again. Only photos already attached to an impact. */
export async function setPhotoHidden(db: DB, id: string, hidden: boolean, by: string) {
  const [row] = await db
    .update(media)
    .set({ hidden, hiddenBy: hidden ? by.slice(0, 120) : null })
    .where(and(eq(media.id, id), sql`${media.submissionId} is not null`))
    .returning({ id: media.id, submissionId: media.submissionId });
  return row ?? null;
}

/** Photos of one impact in the creator's order. Validators get every photo with what was read from the file; the public gets only what is visible. */
export async function photosOf(db: DB, submissionId: string, validator: boolean) {
  const rows = await db.select().from(media).where(eq(media.submissionId, submissionId)).orderBy(media.position, media.createdAt);
  if (validator) {
    return rows.map((r) => ({
      id: r.id,
      cover: r.isCover,
      hidden: r.hidden,
      hiddenBy: r.hiddenBy,
      takenAt: r.takenAt ? r.takenAt.toISOString() : null,
      lat: r.lat === null ? null : Number(r.lat),
      lon: r.lon === null ? null : Number(r.lon),
      device: r.device,
      type: r.mime,
    }));
  }
  const [s] = await db.select({ status: impactSubmissions.status }).from(impactSubmissions).where(eq(impactSubmissions.id, submissionId)).limit(1);
  if (!s || !PUBLIC_STATUSES.includes(s.status)) return [];
  return rows.filter((r) => !r.hidden).map((r) => ({ id: r.id, cover: r.isCover }));
}

/**
 * The cover photo (its id) of each impact in `ids`, for catalogue cards. Only photos that are not hidden and only
 * impacts a validator approved: the same rule as the public photo address, so a card never points at a photo that
 * would answer "not found".
 */
export async function coversFor(db: DB, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ id: media.id, submissionId: media.submissionId })
    .from(media)
    .innerJoin(impactSubmissions, eq(media.submissionId, impactSubmissions.id))
    .where(and(inArray(media.submissionId, ids), eq(media.hidden, false), inArray(impactSubmissions.status, ["verified", "tokenized"])))
    .orderBy(desc(media.isCover), media.position, media.createdAt);
  for (const r of rows) if (r.submissionId && !out.has(r.submissionId)) out.set(r.submissionId, r.id);
  return out;
}

let lastSweep = 0;
/** Remove photos nobody sent within the holding time, and photos of impacts rejected long enough ago. At most once an hour. */
export async function sweepMedia(db: DB, now = Date.now(), force = false): Promise<number> {
  if (!force && now - lastSweep < 3_600_000) return 0;
  lastSweep = now;
  const stale = await db
    .delete(media)
    .where(and(isNull(media.submissionId), lt(media.createdAt, new Date(now - PHOTO_LIMITS.holdDays * 86_400_000))))
    .returning({ originalFile: media.originalFile, publicFile: media.publicFile });
  const rejected = await db
    .select({ id: impactSubmissions.id })
    .from(impactSubmissions)
    .where(and(eq(impactSubmissions.status, "rejected"), lt(impactSubmissions.updatedAt, new Date(now - PHOTO_LIMITS.rejectedDays * 86_400_000))));
  const old = rejected.length
    ? await db
        .delete(media)
        .where(inArray(media.submissionId, rejected.map((r) => r.id)))
        .returning({ originalFile: media.originalFile, publicFile: media.publicFile })
    : [];
  await removeFiles([...stale, ...old]);
  return stale.length + old.length;
}
