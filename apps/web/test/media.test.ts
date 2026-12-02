import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb } from "@rb/db/testing";
import { impactSubmissions, media, organizations } from "@rb/db/schema";
import { PHOTO_LIMITS, PHOTO_TEXT, sniffPhotoType } from "../src/lib/media-limits.ts";

const dir = mkdtempSync(join(tmpdir(), "rb-media-test-"));
process.env.MEDIA_DIR = dir;
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const HOLD = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";

type M = typeof import("../src/lib/media.ts");
let m: M;
let db: Awaited<ReturnType<typeof createTestDb>>["db"];
let submissionId: string;

before(async () => {
  m = await import("../src/lib/media.ts");
  db = (await createTestDb()).db;
  const [org] = await db.insert(organizations).values({ walletAddress: "0x00000000000000000000000000000000000000Aa", name: "Test org", slug: "test-org" }).returning({ id: organizations.id });
  const [s] = await db.insert(impactSubmissions).values({ orgId: org.id, title: "t", description: "d", status: "pending_verification" }).returning({ id: impactSubmissions.id });
  submissionId = s.id;
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("the type is read from the bytes, never from a name", () => {
  assert.equal(sniffPhotoType(fixture("plain.jpg").subarray(0, 16)), "image/jpeg");
  assert.equal(sniffPhotoType(fixture("phone.heic").subarray(0, 16)), "image/heic");
  assert.equal(sniffPhotoType(Buffer.from("%PDF-1.7 not a photo at all")), null);
  assert.equal(sniffPhotoType(Buffer.from("<svg onload=alert(1)></svg>    ")), null);
  assert.equal(sniffPhotoType(Buffer.from("GIF89a..........")), null);
  assert.equal(sniffPhotoType(Buffer.from([0xff, 0xd8])), null);
  assert.match(PHOTO_TEXT.rule, /Up to 10 photos, 15 MB each: JPEG, PNG, HEIC or WebP/);
});

test("a photo with camera data: date and place are read, the public copy carries none of it", async () => {
  const stored = await m.storeHoldingPhoto(db, HOLD, fixture("with-camera-data.jpg"));
  assert.ok(stored.takenAt?.startsWith("2026-03-0"));
  assert.equal(stored.hasPlace, true);
  const [row] = await db.select().from(media).where(eq(media.id, stored.id));
  assert.equal(Number(row.lat), 9.787);
  assert.equal(Number(row.lon), 100.058);
  assert.equal(row.device, "TestCam Model 1");
  assert.match(row.originalFile, /^[0-9a-f-]{36}\.jpg$/);
  const exifr = (await import("exifr")).default;
  const publicCopy = readFileSync(m.mediaPath("public", row.publicFile));
  assert.equal(await exifr.parse(publicCopy, true), undefined);
  assert.equal(publicCopy.includes(Buffer.from("TestCam")), false);
  assert.ok(readFileSync(m.mediaPath("originals", row.originalFile)).includes(Buffer.from("TestCam")));
});

test("a phone HEIC file becomes a JPEG copy", async () => {
  const stored = await m.storeHoldingPhoto(db, HOLD, fixture("phone.heic"));
  const [row] = await db.select().from(media).where(eq(media.id, stored.id));
  assert.equal(row.mime, "image/heic");
  assert.equal(sniffPhotoType(readFileSync(m.mediaPath("public", row.publicFile)).subarray(0, 16)), "image/jpeg");
  assert.equal(row.width, 640);
});

test("refusals: too large, not a photo, a broken photo, the eleventh photo", async () => {
  const big = Buffer.concat([fixture("plain.jpg"), Buffer.alloc(PHOTO_LIMITS.maxBytes)]);
  await assert.rejects(m.storeHoldingPhoto(db, OTHER, big), (e: InstanceType<M["PhotoRefused"]>) => e.reason === "too_large" && e.status === 413);
  await assert.rejects(m.storeHoldingPhoto(db, OTHER, Buffer.from("%PDF-1.7 pretending to be photo.jpg")), (e: InstanceType<M["PhotoRefused"]>) => e.reason === "wrong_type");
  const broken = Buffer.concat([fixture("plain.jpg").subarray(0, 40), Buffer.alloc(400, 7)]);
  await assert.rejects(m.storeHoldingPhoto(db, OTHER, broken), (e: InstanceType<M["PhotoRefused"]>) => e.reason === "unreadable");
  for (let i = 0; i < PHOTO_LIMITS.maxPhotos; i++) await m.storeHoldingPhoto(db, OTHER, fixture("plain.jpg"));
  await assert.rejects(m.storeHoldingPhoto(db, OTHER, fixture("plain.jpg")), (e: InstanceType<M["PhotoRefused"]>) => e.reason === "too_many" && e.status === 409);
  // nothing of the refused files stays on disk: 2 + 10 stored photos, each as two files
  assert.equal(readdirSync(join(dir, "originals")).length, 12);
  assert.equal(readdirSync(join(dir, "public")).length, 12);
});

test("who sees a photo: the draft's own browser, a validator, the public only after approval and while not hidden", async () => {
  const rows = await db.select().from(media).where(eq(media.holdingId, HOLD));
  const id = rows[0].id;
  assert.ok(await m.photoFor(db, id, { holding: HOLD, validator: false }, "public"));
  assert.equal(await m.photoFor(db, id, { holding: OTHER, validator: false }, "public"), null);
  assert.equal(await m.photoFor(db, id, { holding: null, validator: false }, "public"), null);
  assert.equal(await m.photoFor(db, id, { holding: HOLD, validator: false }, "original"), null);
  assert.equal(await m.photoFor(db, "../../etc/passwd", { validator: true }, "original"), null);

  // attach: needs the confirmation and the right draft number
  assert.equal(m.parsePhotoAttach({ holding: HOLD, ids: [id], consent: false }).ok, false);
  assert.equal(m.parsePhotoAttach({ holding: HOLD, ids: ["x"], consent: true }).ok, false);
  assert.deepEqual(m.parsePhotoAttach(undefined), { ok: true, value: null });
  assert.equal(await m.attachPhotos(db, submissionId, { holding: OTHER, ids: [id], consent: true }), 0);
  const ids = rows.map((r) => r.id).reverse();
  const parsed = m.parsePhotoAttach({ holding: HOLD, ids, cover: ids[1], consent: true });
  assert.ok(parsed.ok && parsed.value);
  assert.equal(await m.attachPhotos(db, submissionId, parsed.value!), 2);
  assert.equal(await m.attachPhotos(db, submissionId, parsed.value!), 0); // only once

  // pending impact: nobody but a validator, and the draft number no longer opens it
  assert.equal(await m.photoFor(db, id, { holding: HOLD, validator: false }, "public"), null);
  assert.deepEqual(await m.photosOf(db, submissionId, false), []);
  assert.equal((await m.coversFor(db, [submissionId])).size, 0); // no cover on a card before approval
  assert.equal((await m.photosOf(db, submissionId, true)).length, 2);
  assert.ok(await m.photoFor(db, id, { validator: true }, "original"));
  assert.equal(await m.removeHoldingPhoto(db, HOLD, id), false); // an attached photo cannot be removed by the creator's draft

  await db.update(impactSubmissions).set({ status: "verified" }).where(eq(impactSubmissions.id, submissionId));
  const pub = await m.photoFor(db, id, { validator: false }, "public");
  assert.equal(pub?.access, "public");
  assert.equal(await m.photoFor(db, id, { validator: false }, "original"), null);
  const list = await m.photosOf(db, submissionId, false);
  assert.deepEqual(list.map((p) => p.id), ids);
  assert.deepEqual(list.map((p) => p.cover), [false, true]);
  assert.equal("lat" in list[0], false);
  assert.equal((await m.coversFor(db, [submissionId])).get(submissionId), id); // the creator's cover, id only

  assert.ok(await m.setPhotoHidden(db, id, true, "Validator A"));
  assert.equal(await m.photoFor(db, id, { validator: false }, "public"), null);
  assert.equal((await m.photosOf(db, submissionId, false)).length, 1);
  const next = (await m.coversFor(db, [submissionId])).get(submissionId);
  assert.ok(next && next !== id); // a hidden photo is never a cover; the next visible one is
  assert.ok(await m.setPhotoHidden(db, next, true, "Validator A"));
  assert.equal((await m.coversFor(db, [submissionId])).size, 0);
  await db.update(impactSubmissions).set({ status: "rejected" }).where(eq(impactSubmissions.id, submissionId));
  await m.setPhotoHidden(db, id, false, "Validator A");
  assert.equal((await m.coversFor(db, [submissionId])).size, 0); // a rejected impact shows no cover
  assert.deepEqual(await m.photosOf(db, submissionId, false), []);
  await db.update(impactSubmissions).set({ status: "verified" }).where(eq(impactSubmissions.id, submissionId));
  await m.setPhotoHidden(db, next, false, "Validator A");
  await db.update(impactSubmissions).set({ status: "verified" }).where(eq(impactSubmissions.id, submissionId));
});

test("clean-up: unsent photos after 7 days, photos of a rejected impact after 30 days; fresh ones stay", async () => {
  assert.equal(await m.sweepMedia(db, Date.now(), true), 0);
  const in8days = Date.now() + 8 * 86_400_000;
  assert.equal(await m.sweepMedia(db, in8days, true), PHOTO_LIMITS.maxPhotos); // the ten never sent
  assert.equal(readdirSync(join(dir, "originals")).length, 2);
  await db.update(impactSubmissions).set({ status: "rejected", updatedAt: new Date() }).where(eq(impactSubmissions.id, submissionId));
  assert.equal(await m.sweepMedia(db, Date.now() + 29 * 86_400_000, true), 0);
  assert.equal(await m.sweepMedia(db, Date.now() + 31 * 86_400_000, true), 2);
  assert.equal(readdirSync(join(dir, "originals")).length, 0);
  assert.equal(readdirSync(join(dir, "public")).length, 0);
});
