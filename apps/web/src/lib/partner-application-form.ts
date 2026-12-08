// The application to become a partner: its fields and their checks. Shared by the form and the server. Pure.
import { IMPACT_AREAS } from "@rb/impact-engine";

export interface ApplicationFields {
  name: string;
  website: string;
  contact: string;
  domains: string[];
  whoDoes: string;
  countries: string;
  volume: string;
  recordUrl: string;
  recordCheck: string;
}

export const EMPTY_APPLICATION: ApplicationFields = { name: "", website: "", contact: "", domains: [], whoDoes: "", countries: "", volume: "", recordUrl: "", recordCheck: "" };

export const LIMITS = { name: 120, website: 200, contact: 120, whoDoes: 600, countries: 200, volume: 200, recordUrl: 300, recordCheck: 600 } as const;

export type ApplicationErrors = Partial<Record<keyof ApplicationFields, string>>;

/** A web address as typed ("reefkeep.org" or with https://), or "" when it is not one. */
export function webAddress(v: string): string {
  const t = v.trim();
  if (!t || /\s/.test(t)) return "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return "";
    return /\.[a-z0-9-]{2,}$/i.test(u.hostname) ? u.href : "";
  } catch {
    return "";
  }
}

const isContact = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /^@[a-z0-9_]{4,32}$/i.test(v) || /^(https:\/\/)?t\.me\/[a-z0-9_]{4,32}$/i.test(v);

const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max + 1) : "");

/** What was sent, cut to shape, with what is wrong with it. Nothing is wrong when `errors` is empty. */
export function checkApplication(raw: unknown): { fields: ApplicationFields; errors: ApplicationErrors } {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const fields: ApplicationFields = {
    name: line(r.name, LIMITS.name),
    website: line(r.website, LIMITS.website),
    contact: line(r.contact, LIMITS.contact),
    domains: Array.isArray(r.domains) ? IMPACT_AREAS.filter((a) => (r.domains as unknown[]).includes(a)) : [],
    whoDoes: line(r.whoDoes, LIMITS.whoDoes),
    countries: line(r.countries, LIMITS.countries),
    volume: line(r.volume, LIMITS.volume),
    recordUrl: line(r.recordUrl, LIMITS.recordUrl),
    recordCheck: line(r.recordCheck, LIMITS.recordCheck),
  };
  const errors: ApplicationErrors = {};
  if (fields.name.length < 2) errors.name = "Write the name people know you by.";
  if (!webAddress(fields.website)) errors.website = `${fields.website ? "This is not a web address" : "Add your website"}. Example: https://reefkeep.org`;
  if (!isContact(fields.contact)) errors.contact = "Write an email address or a Telegram name, like @reefkeep.";
  if (!fields.domains.length) errors.domains = "Choose at least one kind.";
  if (fields.whoDoes.length < 10) errors.whoDoes = "Say who does the work.";
  if (fields.countries.length < 2) errors.countries = "Name the countries.";
  if (!fields.volume) errors.volume = "A rough number is enough.";
  if (!webAddress(fields.recordUrl)) errors.recordUrl = "Add a link we can open. Example: https://reefkeep.org/logs";
  if (fields.recordCheck.length < 10) errors.recordCheck = "Say who looks at an entry before you keep it.";
  for (const [k, max] of Object.entries(LIMITS) as [keyof typeof LIMITS, number][]) {
    if (fields[k].length > max) errors[k] = `Keep it under ${max} characters.`;
  }
  if (!errors.website) fields.website = webAddress(fields.website);
  if (!errors.recordUrl) fields.recordUrl = webAddress(fields.recordUrl);
  return { fields, errors };
}
