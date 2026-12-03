// Who may open an impact that is not public yet (being checked, or not verified): the creator it is paid to
// (creator sign-in, cookie) and signed-in validators. Everyone else, buyers included, gets a neutral page.
import { headers } from "next/headers";
import { getDb } from "./db";
import { SITE_URL } from "./site";
import { authenticate } from "./validator-auth";
import { creatorSessionWallet } from "./creator-auth";
import { creatorImpacts } from "./creator-screen";

export async function canSeePrivateImpact(submissionId: string): Promise<boolean> {
  try {
    const req = new Request(SITE_URL, { headers: await headers() });
    if (await authenticate(req)) return true;
    const db = await getDb();
    const wallet = await creatorSessionWallet(db, req);
    if (!wallet) return false;
    return (await creatorImpacts(db, wallet)).some((r) => r.submissionId === submissionId);
  } catch {
    return false;
  }
}
