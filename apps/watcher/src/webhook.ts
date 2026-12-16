import { CONFIG, type Env } from "./config.ts";
import { msg } from "./messages.ts";
import type { Deps } from "./run.ts";
import { chatIds, safeEqual, tg } from "./telegram.ts";

interface Update {
  callback_query?: {
    id: string;
    from?: { id?: number; first_name?: string };
    data?: string;
    message?: { message_id?: number; chat?: { id?: number } };
  };
}

/**
 * Telegram's webhook. Wrong secret: 401 and nothing else happens. A button press does something only when both the
 * person and the chat are on the approved list, and only for an alert id we sent.
 */
export async function handleTelegram(req: Request, env: Env, deps: Pick<Deps, "fetch">): Promise<Response> {
  const given = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!env.TELEGRAM_WEBHOOK_SECRET || !safeEqual(given, String(env.TELEGRAM_WEBHOOK_SECRET))) return new Response("no", { status: 401 });
  let u: Update;
  try {
    u = (await req.json()) as Update;
  } catch {
    return new Response("ok");
  }
  const q = u.callback_query;
  const m = /^ack:([0-9a-f]{10})$/.exec(q?.data ?? "");
  if (!q || !m) return new Response("ok");
  const approved = chatIds(env);
  const fromId = String(q.from?.id ?? "");
  const chatId = String(q.message?.chat?.id ?? "");
  if (!approved.includes(fromId) || !approved.includes(chatId)) {
    await tg(deps.fetch, env, "answerCallbackQuery", { callback_query_id: q.id, text: "Not allowed" }).catch(() => {});
    return new Response("ok");
  }
  const who = String(q.from?.first_name ?? fromId).slice(0, 40);
  await env.STATE.put(`ack:${m[1]}`, JSON.stringify({ by: fromId, at: Date.now() }), { expirationTtl: 86400 });
  await tg(deps.fetch, env, "answerCallbackQuery", { callback_query_id: q.id, text: "OK" }).catch(() => {});
  if (q.message?.message_id) {
    await tg(deps.fetch, env, "editMessageReplyMarkup", { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    await tg(deps.fetch, env, "sendMessage", { chat_id: chatId, text: msg(CONFIG.lang, "acked", { who }), parse_mode: "HTML", reply_to_message_id: q.message.message_id }).catch(() => {});
  }
  return new Response("ok");
}
