// Mail out of the app (partner-notifications): plain SMTP, no login, no TLS, to a host and port from the environment. The
// hop stays on the server (the server's own mail server, reached over the container network). Only the recorder container
// calls this; the web side never talks SMTP. With MAIL_SMTP_HOST unset nothing is sent. Addresses are validated before
// they get here; the library encodes every header, and nothing a person typed goes into a header (subjects are fixed text).
import nodemailer, { type Transporter } from "nodemailer";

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
        ignoreTLS: true, // no TLS and no login: the hop never leaves the server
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
const bare = (from: string) => /<([^<>@\s]+@[^<>\s]+)>/.exec(from)?.[1] ?? from;

export async function sendMail(m: MailMessage): Promise<MailResult> {
  if (!mailOn() && !override) return { ok: false, reason: "off", hard: false, detail: "mail is not switched on" };
  const from = env("MAIL_FROM") || DEFAULT_FROM;
  const replyTo = env("MAIL_REPLY_TO");
  if (![m.to, m.subject, from, replyTo].every(clean)) return { ok: false, reason: "refused", hard: false, detail: "a header holds a line break" };
  try {
    // The envelope sender is the signed domain's address, the same as From.
    await transport().sendMail({ from, to: m.to, subject: m.subject, text: m.text, envelope: { from: bare(from), to: m.to }, ...(replyTo ? { replyTo } : {}), headers: { "Auto-Submitted": "auto-generated" } });
    return { ok: true };
  } catch (e) {
    const err = e as { responseCode?: number; message?: string };
    const code = err.responseCode ?? 0;
    // A 5xx reply inside the session is the mail server saying this address does not work. Later bounces are not received.
    return { ok: false, reason: code >= 500 ? "refused" : "failed", hard: code >= 500 && code < 600, detail: String(err.message ?? "send failed").slice(0, 300) };
  }
}
