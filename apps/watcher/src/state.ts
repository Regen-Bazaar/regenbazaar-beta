import type { Env } from "./config.ts";

export interface Pending {
  chainId: number;
  uid: string;
  tx: string;
  seenAt: number; // unix seconds
  unchecked?: boolean; // the "could not check" message went out
}
export interface AlertRec {
  key: string;
  html: string;
  chats: { chat: string; messageId: number }[];
  lastSent: number;
  count: number;
  every?: number; // seconds between repeats, when it is not the usual interval
}
export interface Health {
  bad: number;
  down: boolean;
}
export interface Retry {
  chats: string[]; // chats that did not get the message
  html: string;
  since: number;
  ackId?: string; // a missed alert: sent again with its button while it is still open
}
export interface State {
  v: 1;
  cursors: Record<string, number>;
  sent: Record<string, number>; // notification key -> unix seconds, so a re-read block never repeats a message
  pending: Record<string, Pending>;
  retry: Retry[]; // one-shot messages a chat missed; sent again for a few hours
  alerts: Record<string, AlertRec>; // open alerts and unconfirmed records, repeated until someone confirms
  health: Record<string, Health>;
  lastAliveDay: string;
  lastFlush: number;
}

export const fresh = (): State => ({ v: 1, cursors: {}, sent: {}, pending: {}, retry: [], alerts: {}, health: {}, lastAliveDay: "", lastFlush: 0 });

export async function loadState(env: Env): Promise<State> {
  const raw = await env.STATE.get("state");
  if (!raw) return fresh();
  try {
    const s = JSON.parse(raw) as State;
    return s?.v === 1 ? { ...fresh(), ...s } : fresh();
  } catch {
    return fresh();
  }
}

export async function saveState(env: Env, s: State, nowSec: number): Promise<void> {
  for (const [k, t] of Object.entries(s.sent)) if (nowSec - t > 3 * 86400) delete s.sent[k];
  s.lastFlush = nowSec;
  await env.STATE.put("state", JSON.stringify(s));
}
