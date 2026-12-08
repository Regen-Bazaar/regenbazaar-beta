// Creator drafts live in the creator's own browser, on that device, and nowhere else: there is no creator
// account yet, so the server has no way to know whose draft it is. Nothing here talks to the network.

import { COST_CATEGORIES, type ExtractedActionV02 } from "@rb/impact-engine";
import { PHOTO_LIMITS, type PhotoRef } from "../media-limits";
import { EMPTY_FORM, LAST_STEP, MAX_DESCRIPTION, MAX_LINKS, MAX_OTHER_ACTIONS, MAX_TITLE, type TokenizeForm } from "./form";

export const DRAFTS_KEY = "rb.tokenize.drafts.v1";
export const MAX_DRAFTS = 5;

export interface Draft {
  id: string;
  savedAt: string; // ISO time
  step: number;
  form: TokenizeForm;
}

/** The part of Web Storage we use; tests pass a plain object. */
export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Whether this browser lets us keep a draft (private windows and blocked storage do not). */
export function canStore(store: Store | null | undefined): boolean {
  if (!store) return false;
  try {
    const k = `${DRAFTS_KEY}.probe`;
    store.setItem(k, "1");
    const ok = store.getItem(k) === "1";
    store.removeItem(k);
    return ok;
  } catch {
    return false;
  }
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const numOrUndef = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);

function action(raw: unknown): ExtractedActionV02 | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.actionType !== "string" || !/^[a-z0-9_]{1,60}$/.test(a.actionType)) return null;
  const out: ExtractedActionV02 = { actionType: a.actionType, quantity: numOrUndef(a.quantity, 1e12) ?? 0, unit: str(a.unit, 30) };
  const areaHa = numOrUndef(a.areaHa, 1_000_000);
  const survivalRate = numOrUndef(a.survivalRate, 1);
  if (areaHa !== undefined) out.areaHa = areaHa;
  if (survivalRate !== undefined) out.survivalRate = survivalRate;
  if (a.mangroveForm === "tree" || a.mangroveForm === "shrub") out.mangroveForm = a.mangroveForm;
  return out;
}

function photo(raw: unknown): PhotoRef | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== "string" || !/^[0-9a-f-]{36}$/i.test(p.id)) return null;
  const takenAt = typeof p.takenAt === "string" && !Number.isNaN(Date.parse(p.takenAt)) ? p.takenAt.slice(0, 30) : undefined;
  return { id: p.id, name: str(p.name, 120), takenAt, hasPlace: p.hasPlace === true };
}

/** A stored form is data from disk, not trusted state: keep only the known fields, in their types and sizes. */
export function sanitizeForm(raw: unknown): TokenizeForm | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const spentRaw = r.spent && typeof r.spent === "object" ? (r.spent as Record<string, unknown>) : {};
  const links = Array.isArray(r.links)
    ? [...new Set(r.links.filter((l): l is string => typeof l === "string" && /^https:\/\/\S{3,2040}$/.test(l)))].slice(0, MAX_LINKS)
    : [];
  return {
    ...EMPTY_FORM,
    description: str(r.description, MAX_DESCRIPTION * 2),
    title: str(r.title, MAX_TITLE),
    orgName: str(r.orgName, 100),
    payoutWallet: str(r.payoutWallet, 100),
    actions: Array.isArray(r.actions) ? r.actions.map(action).filter((a): a is ExtractedActionV02 => a !== null).slice(0, 40) : [],
    actionsFromText: str(r.actionsFromText, MAX_DESCRIPTION * 2),
    domain: str(r.domain, 30),
    otherActions: str(r.otherActions, MAX_OTHER_ACTIONS),
    country: str(r.country, 2),
    ecosystem: str(r.ecosystem, 30),
    lat: str(r.lat, 24),
    lon: str(r.lon, 24),
    adjacent: r.adjacent === true,
    periodStart: /^\d{4}-\d{2}-\d{2}$/.test(str(r.periodStart, 10)) ? str(r.periodStart, 10) : "",
    periodEnd: /^\d{4}-\d{2}-\d{2}$/.test(str(r.periodEnd, 10)) ? str(r.periodEnd, 10) : "",
    links,
    photos: Array.isArray(r.photos) ? r.photos.map(photo).filter((p): p is PhotoRef => p !== null).slice(0, PHOTO_LIMITS.maxPhotos) : [],
    consent: r.consent === true,
    registry: str(r.registry, 30),
    serial: str(r.serial, 100),
    currency: /^[A-Z]{3}$/.test(str(r.currency, 3)) ? str(r.currency, 3) : "",
    hours: str(r.hours, 24),
    hourly: str(r.hourly, 24),
    spent: Object.fromEntries(COST_CATEGORIES.map((k) => [k, str(spentRaw[k], 24)] as const).filter(([, v]) => v !== "")),
    partnerId: /^[0-9a-f-]{36}$/i.test(str(r.partnerId, 36)) ? str(r.partnerId, 36) : "",
  };
}

function draft(raw: unknown): Draft | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const form = sanitizeForm(r.form);
  if (!form || typeof r.id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(r.id)) return null;
  if (typeof r.savedAt !== "string" || Number.isNaN(Date.parse(r.savedAt))) return null;
  const step = typeof r.step === "number" && Number.isInteger(r.step) && r.step >= 0 && r.step <= LAST_STEP ? r.step : 0;
  return { id: r.id, savedAt: new Date(Date.parse(r.savedAt)).toISOString(), step, form };
}

/** Drafts on this device, newest first. A damaged store reads as no drafts. */
export function loadDrafts(store: Store): Draft[] {
  try {
    const raw: unknown = JSON.parse(store.getItem(DRAFTS_KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .map(draft)
      .filter((d): d is Draft => d !== null)
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      .slice(0, MAX_DRAFTS);
  } catch {
    return [];
  }
}

/** Add or replace one draft. False when the device refused (full or blocked storage). */
export function saveDraft(store: Store, d: Draft): boolean {
  try {
    const rest = loadDrafts(store).filter((x) => x.id !== d.id);
    store.setItem(DRAFTS_KEY, JSON.stringify([d, ...rest].slice(0, MAX_DRAFTS)));
    return true;
  } catch {
    return false;
  }
}

export function removeDraft(store: Store, id: string): void {
  try {
    const rest = loadDrafts(store).filter((x) => x.id !== id);
    if (rest.length) store.setItem(DRAFTS_KEY, JSON.stringify(rest));
    else store.removeItem(DRAFTS_KEY);
  } catch {
    // nothing to remove on a device that cannot store
  }
}

/** A form with nothing typed is not worth a draft. */
export function isEmptyForm(f: TokenizeForm): boolean {
  // The payout wallet fills in by itself from the connected wallet, and the partner from a partner's link: neither
  // alone makes a draft.
  return JSON.stringify({ ...f, payoutWallet: "", partnerId: "" }) === JSON.stringify(EMPTY_FORM);
}

export function newDraftId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `d-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "14:02", "yesterday 18:40" or "12 Nov 18:40", in the device's own time. */
export function savedText(iso: string, now: Date = new Date()): string {
  const t = new Date(iso);
  const time = `${pad(t.getHours())}:${pad(t.getMinutes())}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(t)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `yesterday ${time}`;
  return `${t.getDate()} ${MONTHS[t.getMonth()]}${t.getFullYear() === now.getFullYear() ? "" : ` ${t.getFullYear()}`} ${time}`;
}
