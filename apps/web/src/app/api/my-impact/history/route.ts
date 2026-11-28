import { NextResponse } from "next/server";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { purchaseHistory } from "../../../../lib/purchase-record/read";
import { networkByChainId } from "../../../../lib/networks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/my-impact/history?wallet=0x… — what the connected wallet bought and retired, with the price paid and
// the on-chain record (next-version 2.7 row 15). All of it is public on the chain; the page asks only for the
// connected address and offers no lookup of other addresses. No names or profile data in this answer.
export async function GET(req: Request) {
  const wallet = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) return NextResponse.json({ error: "not a wallet address" }, { status: 400 });
  if (!rateLimit(`history:${clientIp(req)}`, 60, 60_000)) return NextResponse.json({ error: "too many requests, try again in a minute" }, { status: 429 });
  const rows = await purchaseHistory(await getDb(), wallet, { limit: 500 });
  return NextResponse.json(
    {
      wallet: wallet.toLowerCase(),
      history: rows.map((r) => ({ date: r.date, kind: r.kind, network: networkByChainId(r.chainId)?.chain.name ?? null, domain: r.domain, tokenId: r.tokenId, submissionId: r.submissionId, title: r.title, editions: r.editions, pricePaid: r.pricePaid, txUrl: r.txUrl })),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
