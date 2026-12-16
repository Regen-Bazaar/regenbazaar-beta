import type { Env } from "./config.ts";
import type { Fetch } from "./rpc.ts";

export const esc = (s: unknown): string =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function chatIds(env: Env): string[] {
  return String(env.TELEGRAM_CHAT_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s));
}

export async function tg(f: Fetch, env: Env, method: string, body: Record<string, unknown>): Promise<any> {
  let res: Response;
  try {
    res = await f(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error(`telegram ${method}: unreachable`); // never include the url: it holds the token
  }
  if (!res.ok) throw new Error(`telegram ${method}: ${res.status}`);
  const j = (await res.json()) as { ok?: boolean; result?: unknown };
  if (!j.ok) throw new Error(`telegram ${method}: not ok`);
  return j.result;
}

export interface Sent {
  chat: string;
  messageId: number;
}

/** Send one message to every approved chat. Succeeds when at least one chat got it. */
export type Delivery = Sent[] & { failed: string[] }; // failed = chats that did not get the message

export async function sendAll(f: Fetch, env: Env, html: string, ackId?: string, only?: string[]): Promise<Delivery> {
  const out = [] as unknown as Delivery;
  out.failed = [];
  let lastErr = "no chat configured";
  for (const chat of only ?? chatIds(env)) {
    try {
      const r = await tg(f, env, "sendMessage", {
        chat_id: chat,
        text: html.slice(0, 4000),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        ...(ackId ? { reply_markup: { inline_keyboard: [[{ text: "✅ Принято / Seen", callback_data: `ack:${ackId}` }]] } } : {}),
      });
      out.push({ chat, messageId: (r as { message_id: number }).message_id });
    } catch (e) {
      lastErr = (e as Error).message;
      out.failed.push(chat);
      console.error("send failed", lastErr);
    }
  }
  if (!out.length) throw new Error(lastErr);
  return out;
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
