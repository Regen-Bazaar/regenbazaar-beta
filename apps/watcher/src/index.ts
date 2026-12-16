import type { Env } from "./config.ts";
import { runOnce } from "./run.ts";
import { handleTelegram } from "./webhook.ts";

const deps = { fetch: (...a: Parameters<typeof fetch>) => fetch(...a), now: () => Date.now() };

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runOnce(env, deps).then(() => undefined));
  },
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/telegram") return handleTelegram(req, env, deps);
    return new Response("not found", { status: 404 });
  },
};
