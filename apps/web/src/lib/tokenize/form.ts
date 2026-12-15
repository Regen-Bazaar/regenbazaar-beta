// The tokenize form as one plain object: what the creator typed, the checks on it and the body sent on
// "Send for verification". No React here, so the checks are tested without a browser.

import {
  COST_CATEGORIES,
  FX_USD,
  type CostCategory,
  type CostDeclaration,
  type ExtractedActionV02,
} from "@rb/impact-engine";
import { PHOTO_LIMITS, type PhotoRef } from "../media-limits";

export const STEPS = ["What you did", "Check actions", "Where and when", "Proof", "What it took", "Review"] as const;
export const LAST_STEP = STEPS.length - 1;

export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 5000;
export const MAX_LINKS = 10;
export const MAX_OTHER_ACTIONS = 500;
/** Registries that issue carbon units: only these take a serial number. */
export const CARBON_STANDARDS: readonly string[] = ["verra", "gold_standard", "plan_vivo"];
export const OTHER_PREFIX = "Also, in their own words: ";
/** The prefix of impacts sent before 15.12.2026: still read when one is opened for editing. */
export const OLD_OTHER_PREFIX = "Also, in the creator's words: ";

/** The text as it is sent: the creator's description, then the actions they described in their own words. */
export function fullDescription(f: Pick<TokenizeForm, "description" | "otherActions">): string {
  const other = f.otherActions.trim();
  return other ? `${f.description.trim()}\n\n${OTHER_PREFIX}${other}` : f.description;
}

export interface TokenizeForm {
  // 1. what
  description: string;
  title: string;
  orgName: string;
  payoutWallet: string;
  // 2. actions: read from the text, then corrected by the creator
  actions: ExtractedActionV02[];
  actionsFromText: string; // the text the list was read from; a changed text is read again
  domain: string; // "" = detected from the actions
  otherActions: string; // work that is not in our list, in the creator's words; read by a validator, never scored
  // 3. where and when
  country: string;
  ecosystem: string;
  lat: string;
  lon: string;
  adjacent: boolean;
  periodStart: string;
  periodEnd: string;
  // 4. proof
  links: string[];
  photos: PhotoRef[]; // uploaded to the holding area of this draft; the first one is the cover
  consent: boolean; // "I may publish these photos, and the people shown agreed."
  registry: string;
  serial: string;
  // 5. what it took
  currency: string;
  hours: string;
  hourly: string;
  spent: Partial<Record<CostCategory, string>>;
  // 1. "Did this impact come through a partner?" — the partner's id, "" for none
  partnerId: string;
}

export const EMPTY_FORM: TokenizeForm = {
  description: "",
  title: "",
  orgName: "",
  payoutWallet: "",
  actions: [],
  actionsFromText: "",
  domain: "",
  otherActions: "",
  country: "",
  ecosystem: "",
  lat: "",
  lon: "",
  adjacent: false,
  periodStart: "",
  periodEnd: "",
  links: [],
  photos: [],
  consent: false,
  registry: "",
  serial: "",
  currency: "",
  hours: "",
  hourly: "",
  spent: {},
  partnerId: "",
};

const EXAMPLE_TEXT =
  "In March 2026 our volunteers planted 3000 mangroves on 1.2 hectares at Thong Nai Pan, Koh Phangan, and collected 380 kg of plastic waste from the beach. We taught 30 students about coastal ecosystems.";

/** The Koh Phangan sample. The payout wallet is the connected one when there is one; we never invent an address. */
export function exampleForm(wallet?: string): TokenizeForm {
  return {
    ...EMPTY_FORM,
    description: EXAMPLE_TEXT,
    title: "Mangrove planting and beach cleanup, Thong Nai Pan",
    orgName: "Green Coast Community",
    payoutWallet: wallet ?? "",
    actions: [
      { actionType: "mangroves_planted", quantity: 3000, unit: "trees", areaHa: 1.2 },
      { actionType: "waste_collected_kg", quantity: 380, unit: "kg" },
      { actionType: "students_taught", quantity: 30, unit: "students" },
    ],
    actionsFromText: EXAMPLE_TEXT,
    country: "TH",
    ecosystem: "mangrove",
    lat: "9.7870",
    lon: "100.0580",
    periodStart: "2026-03-01",
    periodEnd: "2026-03-31",
    links: ["https://www.facebook.com/example/posts/1", "https://www.instagram.com/p/example"],
    registry: "none",
    currency: "THB",
    hours: "60",
    hourly: "60",
    spent: { materials: "3000", transport: "1500", food: "1200" },
  };
}

export function num(s: string): number | undefined {
  const t = s.trim().replace(",", ".");
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? n : undefined;
}

const WALLET = /^0x[0-9a-fA-F]{40}$/;
// Same alphabet as the server's registry check.
const SERIAL = /^[A-Za-z0-9._:/-]{1,100}$/;

export type LinkCheck = { ok: true; url: string } | { ok: false; error: string };

/** One typed link, as the server will accept it: https only, no credentials, at most 2048 characters. */
export function normalizeLink(raw: string, existing: readonly string[] = []): LinkCheck {
  let t = raw.trim();
  if (!t) return { ok: false, error: "Paste a link first." };
  if (/\s/.test(t)) return { ok: false, error: "This is not a link. It starts with https://" };
  if (/^http:\/\//i.test(t)) return { ok: false, error: "The link must start with https://" };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t) && /^[^/]+\.[^/]{2,}/.test(t)) t = `https://${t}`;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return { ok: false, error: "This is not a link. It starts with https://" };
  }
  if (u.protocol !== "https:" || !u.hostname.includes(".")) return { ok: false, error: "This is not a link. It starts with https://" };
  if (u.username || u.password) return { ok: false, error: "Remove the name and password from the link." };
  if (u.href.length > 2048) return { ok: false, error: "This link is too long." };
  if (existing.includes(u.href)) return { ok: false, error: "This link is already in the list." };
  if (existing.length >= MAX_LINKS) return { ok: false, error: `Up to ${MAX_LINKS} links.` };
  return { ok: true, url: u.href };
}

export interface Problem {
  step: number; // 0-based
  field: string;
  text: string; // under the field
  fix: string; // one line in "things to fix before sending"
}

/** Everything that stops sending. The step screens show the lines of their own step, the review step shows all. */
export function checkForm(f: TokenizeForm): Problem[] {
  const out: Problem[] = [];
  const add = (step: number, field: string, text: string, fix: string) => out.push({ step, field, text, fix });

  const text = f.description.trim();
  if (!text) add(0, "description", "Describe what you did.", "Describe what you did");
  else if (fullDescription(f).length > MAX_DESCRIPTION) add(0, "description", `Shorten the text to ${MAX_DESCRIPTION.toLocaleString("en-US")} characters.`, "Shorten your text");
  else if (!/\d/.test(text) && f.actions.length === 0) {
    add(0, "description", "Add numbers: how many, of what, when. We need at least one action we can count.", "Add numbers to your text");
  }
  if (!f.title.trim()) add(0, "title", "Add a short title.", "Add a title");
  if (!f.orgName.trim()) add(0, "orgName", "Add your name or the name of your organisation.", "Add your name or organisation");
  const wallet = f.payoutWallet.trim();
  if (!wallet) add(0, "payoutWallet", "Connect the wallet that receives the payment. You sign the impact with it.", "Connect your payout wallet");
  else if (!WALLET.test(wallet)) add(0, "payoutWallet", "This is not a wallet address. It starts with 0x and has 42 characters.", "Correct the payout wallet");

  if (text && f.actionsFromText === f.description) {
    if (f.actions.length === 0) add(1, "actions", "Add at least one action we can count.", "Add at least one action");
    f.actions.forEach((a, i) => {
      if (!(a.quantity > 0)) add(1, `action-${i}`, "Give a number above 0.", "Give a number for each action");
    });
  }

  const la = num(f.lat);
  const lo = num(f.lon);
  if (!f.lat.trim() && !f.lon.trim()) {
    add(2, "pin", "Place the pin on the site. A validator needs the point; the public page shows it rounded to about 1 km.", "Place the pin on the map");
  }
  if (f.lat.trim() || f.lon.trim()) {
    if (la === undefined || la < -90 || la > 90) add(2, "lat", "Latitude is a number from -90 to 90.", "Correct the latitude");
    if (lo === undefined || lo < -180 || lo > 180) add(2, "lon", "Longitude is a number from -180 to 180.", "Correct the longitude");
  }
  if (f.periodStart && f.periodEnd && f.periodEnd < f.periodStart) add(2, "periodEnd", "The end is before the start.", "Correct the dates");

  if (f.links.length === 0) {
    add(3, "links", "Add at least one public link. One working public link is the minimum to be listed.", "Add a public link as proof");
  }
  if (f.photos.length > 0 && !f.consent) {
    add(3, "consent", "Tick this line to send the photos, or remove them.", "Confirm that you may publish the photos");
  }
  if (CARBON_STANDARDS.includes(f.registry) && f.serial.trim() && !SERIAL.test(f.serial.trim())) {
    add(3, "serial", "Use letters, digits and . _ : / - only, up to 100 characters.", "Correct the registry serial number");
  }

  const amounts: [string, string][] = [["hours", f.hours], ["hourly", f.hourly], ...COST_CATEGORIES.map((k) => [`spent-${k}`, f.spent[k] ?? ""] as [string, string])];
  let anyAmount = false;
  for (const [field, v] of amounts) {
    if (!v.trim()) continue;
    anyAmount = true;
    const n = num(v);
    if (n === undefined || n < 0 || n > 10_000_000) add(4, field, "Use a number from 0 to 10,000,000.", "Correct the numbers in what it took");
  }
  if (anyAmount && !f.currency) add(4, "currency", "Choose the currency of these numbers.", "Choose a currency");

  return out;
}

export function problemsOfStep(problems: Problem[], step: number): Problem[] {
  return problems.filter((p) => p.step === step);
}

/** The review list: one line per kind of fix. */
export function fixList(problems: Problem[]): { step: number; fix: string }[] {
  const seen = new Set<string>();
  const out: { step: number; fix: string }[] = [];
  for (const p of problems) {
    const key = `${p.step}:${p.fix}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ step: p.step, fix: p.fix });
  }
  return out;
}

/** What the work took, as the server expects it. Null when no currency is chosen. */
export function buildCost(f: TokenizeForm): CostDeclaration | null {
  if (!f.currency || !FX_USD[f.currency]) return null;
  return {
    currency: f.currency,
    volunteerHours: num(f.hours) ?? 0,
    hourlyValue: num(f.hourly) ?? 0,
    spent: Object.fromEntries(
      COST_CATEGORIES.map((k) => [k, num(f.spent[k] ?? "") ?? 0] as const).filter(([, v]) => v > 0),
    ),
  };
}

/** Registry as sent and as scored: the serial number goes only with a carbon standard. */
export function registryOf(f: Pick<TokenizeForm, "registry" | "serial">): { standard: string; serial?: string } | undefined {
  if (!f.registry) return undefined;
  if (!CARBON_STANDARDS.includes(f.registry)) return { standard: f.registry };
  return { standard: f.registry, serial: f.serial.trim() || undefined };
}

/** Photos already attached to an impact that is sent again: not in the form, but they still count as proof. */
export interface KeptPhotos {
  count: number;
  datedAndPlaced: boolean; // at least one carries both a date and a place
}
export const NO_KEPT_PHOTOS: KeptPhotos = { count: 0, datedAndPlaced: false };

/**
 * Expected evidence level before a validator looks: one link that opens gives 1; two or more, or one link and a
 * photo that carries both a date and a place, give 2. Links our server could not open (`closed`) are not counted.
 * The validator decides.
 */
export function expectedLevel(f: Pick<TokenizeForm, "links" | "photos">, closed: ReadonlySet<string> = new Set(), kept: KeptPhotos = NO_KEPT_PHOTOS): 0 | 1 | 2 {
  const n = f.links.filter((l) => !closed.has(l)).length;
  const datedAndPlaced = kept.datedAndPlaced || f.photos.some((p) => p.takenAt && p.hasPlace);
  return n >= 2 || (n === 1 && datedAndPlaced) ? 2 : n === 1 ? 1 : 0;
}

/**
 * The body of POST /api/submissions. `holding` is the draft's own number: it names the photos waiting in the
 * holding area, in the creator's order, the first one as the cover.
 */
export function toSubmitBody(f: TokenizeForm, holding?: string): Record<string, unknown> {
  const la = num(f.lat);
  const lo = num(f.lon);
  return {
    title: f.title.trim(),
    description: fullDescription(f),
    domain: f.domain || undefined,
    proofLinks: f.links,
    orgName: f.orgName.trim() || undefined,
    payoutWallet: f.payoutWallet.trim() || undefined,
    actions: f.actionsFromText === f.description ? f.actions : undefined,
    location: la !== undefined && lo !== undefined ? { lat: la, lon: lo, ecosystem: f.ecosystem || undefined } : undefined,
    registry: registryOf(f),
    context: {
      country: f.country || undefined,
      ecosystem: f.ecosystem || undefined,
      adjacentToHabitat: f.adjacent || undefined,
      periodStart: f.periodStart || undefined,
      periodEnd: f.periodEnd || undefined,
    },
    cost: buildCost(f) ?? undefined,
    claimedPartnerId: f.partnerId || undefined,
    photos:
      holding && f.photos.length > 0
        ? { holding, ids: f.photos.slice(0, PHOTO_LIMITS.maxPhotos).map((p) => p.id), cover: f.photos[0].id, consent: f.consent }
        : undefined,
  };
}
