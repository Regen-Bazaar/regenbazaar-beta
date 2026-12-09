// Mail out of the app (partner-notifications): plain SMTP, no login, to a host and port from the environment. The mail
// server is the server's own (Postfix); nothing here goes to an outside service. With MAIL_SMTP_HOST unset nothing is
// sent and callers keep their rows waiting. Addresses are validated before they get here; the library encodes every
// header, and nothing a person typed goes into a header at all (the subject and the sender are fixed text).
import nodemailer, { type Transporter } from "nodemailer";
import { and, eq, isNull } from "drizzle-orm";
import { partnerMembers, partners } from "@rb/db/schema";
import type { DB } from "@rb/db";

export { FIXED_LINE_TEXT as FIXED_LINE } from "./partner-notice-text";
export const DEFAULT_FROM = "Regen Bazaar <notify@mail.regenbazaar.com>";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}
export type MailResult = { ok: true } | { ok: false; reason: "off" | "refused" | "failed"; hard: boolean; detail: string };

const env = (name: string) => (process.env[name] ?? "").trim();
export const mailOn = () => env("MAIL_SMTP_HOST") !== "";

/** Addresses that may receive mail for a partner that is not public (a test run must never mail people). */
export function testAllowlist(): Set<string> {
  return new Set(env("MAIL_TEST_ALLOWLIST").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean));
}

/** Mail for a wallet goes out only if one of its partners is public, or the address is on the test allow-list. */
export async function mayMail(db: DB, wallet: string, address: string): Promise<boolean> {
  if (testAllowlist().has(address.toLowerCase())) return true;
  const rows = await db
    .select({ isPublic: partners.public })
    .from(partnerMembers)
    .innerJoin(partners, eq(partnerMembers.partnerId, partners.id))
    .where(and(eq(partnerMembers.wallet, wallet.toLowerCase()), isNull(partnerMembers.removedAt)));
  return rows.some((r) => r.isPublic);
}

let override: Pick<Transporter, "sendMail"> | null = null;
/** For tests: a transport that does not touch the network. */
export function useTransportForTests(t: Pick<Transporter, "sendMail"> | null) {
  override = t;
}

let cached: { key: string; t: Transporter } | null = null;
function transport(): Pick<Transporter, "sendMail"> {
  if (override) return override;
  const host = env("MAIL_SMTP_HOST");
  const port = Number(env("MAIL_SMTP_PORT") || "25");
  const key = `${host}:${port}`;
  if (!cached || cached.key !== key) {
    cached = {
      key,
      t: nodemailer.createTransport({
        host,
        port,
        secure: false,
        ignoreTLS: true, // the server's own mail server, reached over the host's internal network, no login
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    };
  }
  return cached.t;
}

const clean = (v: string) => !/[\r\n\0]/.test(v);

export async function sendMail(m: MailMessage): Promise<MailResult> {
  if (!mailOn() && !override) return { ok: false, reason: "off", hard: false, detail: "mail is not switched on" };
  const from = env("MAIL_FROM") || DEFAULT_FROM;
  const replyTo = env("MAIL_REPLY_TO");
  if (!clean(m.to) || !clean(m.subject) || !clean(from) || !clean(replyTo)) return { ok: false, reason: "refused", hard: true, detail: "a header holds a line break" };
  try {
    await transport().sendMail({ from, to: m.to, subject: m.subject, text: m.text, ...(replyTo ? { replyTo } : {}), headers: { "Auto-Submitted": "auto-generated" } });
    return { ok: true };
  } catch (e) {
    const err = e as { responseCode?: number; message?: string };
    const code = err.responseCode ?? 0;
    // A 5xx answer to the recipient is the mail server saying this address does not work.
    return { ok: false, reason: code >= 500 ? "refused" : "failed", hard: code >= 500 && code < 600, detail: String(err.message ?? "send failed").slice(0, 300) };
  }
}
