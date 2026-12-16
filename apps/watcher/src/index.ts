import type { Env } from "./config.ts";
import { runOnce } from "./run.ts";
import { StateStore, storeOf } from "./store.ts";
import { handleTelegram } from "./webhook.ts";

export { StateStore };

type WorkerEnv = Omit<Env, "STATE"> & { STATE_DO: DurableObjectNamespace<StateStore> };
const withStore = (env: WorkerEnv): Env => ({ ...env, STATE: storeOf(env.STATE_DO) }) as unknown as Env;

const deps = { fetch: (...a: Parameters<typeof fetch>) => fetch(...a), now: () => Date.now() };

export default {
  async scheduled(_event: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runOnce(withStore(env), deps).then(() => undefined));
  },
  async fetch(req: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/telegram") return handleTelegram(req, withStore(env), deps);
    return new Response("not found", { status: 404 });
  },
};
