// Fixed-window rate limit kept in the database, so the two web copies that take turns share one count.
// (rate-limit.ts counts per process.) A database failure lets the request through: a limiter must not stop sales.
import { lt, sql } from "drizzle-orm";
import { rateHits } from "@rb/db/schema";
import type { DB } from "@rb/db";

export async function sharedRateLimit(db: DB, key: string, max: number, windowMs: number, nowMs = Date.now()): Promise<boolean> {
  const windowStart = Math.floor(nowMs / windowMs) * windowMs;
  try {
    const [row] = await db
      .insert(rateHits)
      .values({ key: key.slice(0, 200), windowStart, hits: 1 })
      .onConflictDoUpdate({ target: [rateHits.key, rateHits.windowStart], set: { hits: sql`${rateHits.hits} + 1` } })
      .returning({ hits: rateHits.hits });
    if (Math.random() < 0.01) await db.delete(rateHits).where(lt(rateHits.windowStart, nowMs - 3_600_000));
    return (row?.hits ?? 1) <= max;
  } catch {
    return true;
  }
}
