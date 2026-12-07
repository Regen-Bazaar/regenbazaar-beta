// A validator's review draft (next version 2.1): what is kept, and the checks on it. Pure code, no database.
import { isCleanupId, isCleanupSource, type CleanupSourceKey } from "./decleanup/sources";

/** Items the validator ticks because code cannot know them (shown, kept in the draft; no level rule reads them yet). */
export const DRAFT_TICKS = ["photos_date_place", "sources_independent", "second_party"] as const;
export type DraftTick = (typeof DRAFT_TICKS)[number];

export const DRAFT_MAX_REASON = 2000; // same limit as the public reason of a decision
export const DRAFT_MAX_NOTE = 4000; // same limit as an internal note
export const DRAFT_DAYS = 90;

export type DraftContent = {
  ticks: DraftTick[];
  level: "" | "P1" | "P2" | "P3" | "P4";
  esm: "" | "1.0" | "1.1" | "1.2" | "1.3";
  partnerId: string;
  reason: string;
  note: string;
  cleanup?: { source: CleanupSourceKey; id: string }; // the partner cleanup typed at approval (DeCleanup only)
};

export const EMPTY_DRAFT: DraftContent = { ticks: [], level: "", esm: "", partnerId: "", reason: "", note: "" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The draft as sent by the page, checked field by field. Returns an error text for anything outside the shape. */
export function parseDraft(raw: unknown): { ok: true; draft: DraftContent } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "the draft must be an object" };
  const r = raw as Record<string, unknown>;
  const ticks = Array.isArray(r.ticks) ? r.ticks : [];
  if (!ticks.every((t) => (DRAFT_TICKS as readonly unknown[]).includes(t))) return { ok: false, error: "unknown tick" };
  const level = r.level ?? "";
  if (!["", "P1", "P2", "P3", "P4"].includes(level as string)) return { ok: false, error: "level must be P1 to P4 or empty" };
  const esm = r.esm ?? "";
  if (!["", "1.0", "1.1", "1.2", "1.3"].includes(esm as string)) return { ok: false, error: "sensitivity must be 1.0 to 1.3 or empty" };
  const partnerId = r.partnerId ?? "";
  if (typeof partnerId !== "string" || (partnerId !== "" && !UUID_RE.test(partnerId))) return { ok: false, error: "partnerId must be a partner id" };
  const reason = r.reason ?? "";
  const note = r.note ?? "";
  if (typeof reason !== "string" || typeof note !== "string") return { ok: false, error: "reason and note must be text" };
  if (reason.length > DRAFT_MAX_REASON) return { ok: false, error: `the reason is limited to ${DRAFT_MAX_REASON} characters` };
  if (note.length > DRAFT_MAX_NOTE) return { ok: false, error: `the note is limited to ${DRAFT_MAX_NOTE} characters` };
  let cleanup: DraftContent["cleanup"];
  if (r.cleanup !== undefined && r.cleanup !== null) {
    const c = r.cleanup as Record<string, unknown>;
    if (!isCleanupSource(c.source) || (c.id !== "" && !isCleanupId(c.id))) return { ok: false, error: "the cleanup must be a chain and a number" };
    cleanup = { source: c.source, id: c.id as string };
  }
  return { ok: true, draft: { ticks: [...new Set(ticks as DraftTick[])], level: level as DraftContent["level"], esm: esm as DraftContent["esm"], partnerId, reason, note, ...(cleanup ? { cleanup } : {}) } };
}

export const isEmptyDraft = (d: DraftContent) => !d.ticks.length && !d.level && !d.esm && !d.partnerId && !d.reason.trim() && !d.note.trim() && !d.cleanup?.id;
