// Board profiles: join with a display name, rename, leave. Names are unique without regard to letter case.
import { eq } from "drizzle-orm";
import { buyerProfiles } from "@rb/db/schema";
import type { DB } from "@rb/db";
import { nameKey, nameProblem, tidyName } from "./board-constants";

export type NameResult = { ok: true } | { ok: false; status: 409 | 422; error: string };

const TAKEN = "This name is taken. Choose another one.";
// The driver wraps the database error: the code sits on the error itself or on its cause.
function isUniqueViolation(e: unknown): boolean {
  for (let x = e as { code?: string; cause?: unknown } | undefined, i = 0; x && i < 4; x = x.cause as typeof x, i++) {
    if (x.code === "23505") return true;
  }
  return false;
}

export async function nameIsFree(db: DB, name: string, exceptWallet?: string): Promise<boolean> {
  const [row] = await db.select({ wallet: buyerProfiles.wallet }).from(buyerProfiles).where(eq(buyerProfiles.nameKey, nameKey(name))).limit(1);
  return !row || row.wallet === exceptWallet;
}

export async function profileOfWallet(db: DB, wallet: string) {
  const [row] = await db.select().from(buyerProfiles).where(eq(buyerProfiles.wallet, wallet.toLowerCase())).limit(1);
  return row ?? null;
}

export async function profileByKey(db: DB, key: string) {
  const [row] = await db.select().from(buyerProfiles).where(eq(buyerProfiles.nameKey, key)).limit(1);
  return row ?? null;
}

/** Adds the wallet to the boards under this name. The wallet must be proven by the caller. */
export async function joinBoard(db: DB, wallet: string, rawName: string): Promise<NameResult> {
  const problem = nameProblem(rawName);
  if (problem) return { ok: false, status: 422, error: problem };
  try {
    await db.insert(buyerProfiles).values({ wallet: wallet.toLowerCase(), displayName: tidyName(rawName), nameKey: nameKey(rawName) });
    return { ok: true };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, status: 409, error: TAKEN };
    throw e;
  }
}

export async function renameOnBoard(db: DB, wallet: string, rawName: string): Promise<NameResult> {
  const problem = nameProblem(rawName);
  if (problem) return { ok: false, status: 422, error: problem };
  try {
    await db.update(buyerProfiles).set({ displayName: tidyName(rawName), nameKey: nameKey(rawName), updatedAt: new Date() }).where(eq(buyerProfiles.wallet, wallet.toLowerCase()));
    return { ok: true };
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, status: 409, error: TAKEN };
    throw e;
  }
}

/** Leaving deletes the row: the profile and every board place are gone at once. Levels and badges are not stored here. */
export async function leaveBoard(db: DB, wallet: string): Promise<void> {
  await db.delete(buyerProfiles).where(eq(buyerProfiles.wallet, wallet.toLowerCase()));
}
