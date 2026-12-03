// The creator wallet signed in on this page request (server components), or null. Read only; never throws.
import { headers } from "next/headers";
import { getDb } from "./db";
import { SITE_URL } from "./site";
import { creatorSessionWallet } from "./creator-auth";

export async function viewerCreatorWallet(): Promise<string | null> {
  try {
    return await creatorSessionWallet(await getDb(), new Request(SITE_URL, { headers: await headers() }));
  } catch {
    return null;
  }
}
