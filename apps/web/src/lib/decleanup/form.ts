// DeCleanup's impact form: a JSON file on IPFS written by the person who did the cleanup. It is untrusted input:
// several gateways, a time and size limit, and every field checked for type and range. Free text and contributor
// names are not kept. SERVER-ONLY.
import { createHash } from "node:crypto";

export const FORM_GATEWAYS = ["https://gateway.pinata.cloud", "https://ipfs.io", "https://dweb.link"];
export const MAX_FORM_BYTES = 64 * 1024;
const TIMEOUT_MS = 8000;
const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,100})$/;

export interface CleanupForm {
  reportedWeightKg: number | null;
  areaM2: number | null;
  bags: number | null;
  durationMin: number | null;
  wasteTypes: string[];
  contributorCount: number;
  cleanupDate: string | null; // YYYY-MM-DD
  siteType: string | null;
  rightsPreset: string | null;
}

export type FormRead = { status: "read"; form: CleanupForm } | { status: "unreadable"; error: string };

export interface FormDeps {
  fetch?: typeof fetch;
  gateways?: string[];
  timeoutMs?: number;
}

const num = (v: unknown, max: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  return s || null;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** DeCleanup's own unit rules: pounds / 2.20462, square feet / 10.764. An unknown unit gives no number. */
function converted(v: unknown, unit: unknown, base: string[], other: string[], divide: number, max: number): number | null {
  const n = num(v, max);
  if (n === null) return null;
  const u = typeof unit === "string" ? unit.trim().toLowerCase() : "";
  if (!u || base.includes(u)) return n;
  return other.includes(u) ? round2(n / divide) : null;
}

export function parseCleanupForm(data: unknown): CleanupForm | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const f = data as Record<string, unknown>;
  const hours = num(f.hours, 1000);
  const minutes = num(f.minutes, 60_000);
  const date = typeof f.cleanupDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.cleanupDate) ? f.cleanupDate : null;
  return {
    reportedWeightKg: converted(f.weight, f.weightUnit, ["kg"], ["lb", "lbs"], 2.20462, 100_000),
    areaM2: converted(f.area, f.areaUnit, ["sqm", "m2", "m²"], ["sqft", "ft2", "ft²"], 10.764, 10_000_000),
    bags: num(f.bags, 10_000),
    durationMin: hours === null && minutes === null ? null : (hours ?? 0) * 60 + (minutes ?? 0),
    wasteTypes: Array.isArray(f.wasteTypes) ? f.wasteTypes.slice(0, 20).map((w) => text(w, 40)).filter((w): w is string => !!w) : [],
    contributorCount: Array.isArray(f.contributors) ? Math.min(f.contributors.length, 1000) : 0,
    cleanupDate: date,
    siteType: text(f.locationType, 40),
    rightsPreset: text(f.rightsAssignment, 60),
  };
}

// A "bafkrei…" identifier is the sha-256 of the file itself, so a gateway's answer can be checked against it.
function rawSha256(cid: string): string | null {
  if (!cid.startsWith("bafkrei")) return null;
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cid.slice(1)) {
    value = ((value << 5) | alphabet.indexOf(ch)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  // version 1, raw, sha2-256, 32 bytes
  return bytes.length === 36 ? Buffer.from(bytes.slice(4)).toString("hex") : null;
}

async function readLimited(res: Response): Promise<Buffer> {
  if (Number(res.headers.get("content-length") ?? 0) > MAX_FORM_BYTES) throw new Error("the form is larger than the limit");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  for (let part = await reader?.read(); part && !part.done; part = await reader!.read()) {
    size += part.value.length;
    if (size > MAX_FORM_BYTES) {
      await reader!.cancel();
      throw new Error("the form is larger than the limit");
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks);
}

export async function fetchCleanupForm(formCid: string, deps: FormDeps = {}): Promise<FormRead> {
  const cid = formCid.trim().replace(/^ipfs:\/\//i, "");
  if (!CID.test(cid)) return { status: "unreadable", error: "the form link is not an IPFS identifier" };
  const get = deps.fetch ?? fetch;
  const expected = rawSha256(cid);
  let error = "no gateway answered";
  for (const gateway of deps.gateways ?? FORM_GATEWAYS) {
    try {
      const res = await get(`${gateway}/ipfs/${cid}`, { signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS) });
      if (!res.ok) {
        error = `gateway answered ${res.status}`;
        continue;
      }
      const body = await readLimited(res);
      if (expected && createHash("sha256").update(body).digest("hex") !== expected) {
        error = "a gateway returned another file";
        continue;
      }
      const form = parseCleanupForm(JSON.parse(body.toString("utf8")));
      return form ? { status: "read", form } : { status: "unreadable", error: "the form is not in the expected shape" };
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 120) : "fetch failed";
    }
  }
  return { status: "unreadable", error };
}
