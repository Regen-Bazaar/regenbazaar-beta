// The watcher's state lives in one Durable Object (SQLite backed, free plan): reads always see the last write, which
// Workers KV does not promise between one minute's run and the next. Imported by index.ts only.
import { DurableObject } from "cloudflare:workers";
import type { Store } from "./config.ts";

export class StateStore extends DurableObject {
  async get(key: string): Promise<string | null> {
    const v = await this.ctx.storage.get<{ v: string; exp?: number }>(key);
    if (!v) return null;
    if (v.exp && v.exp < Date.now()) {
      await this.ctx.storage.delete(key);
      return null;
    }
    return v.v;
  }
  async put(key: string, value: string, ttlSec?: number): Promise<void> {
    await this.ctx.storage.put(key, { v: value, exp: ttlSec ? Date.now() + ttlSec * 1000 : undefined });
  }
  async delete(key: string): Promise<void> {
    await this.ctx.storage.delete(key);
  }
}

export function storeOf(ns: DurableObjectNamespace<StateStore>): Store {
  const stub = ns.get(ns.idFromName("main"));
  return {
    get: (k) => stub.get(k),
    put: (k, v, o) => stub.put(k, v, o?.expirationTtl),
    delete: (k) => stub.delete(k),
  };
}
