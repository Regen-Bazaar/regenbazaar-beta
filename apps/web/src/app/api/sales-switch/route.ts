import { NextResponse } from "next/server";
import { networkSales } from "@rb/db/schema";
import { getDb } from "../../../lib/db";
import { requireActor } from "../../../lib/validator-auth";
import { logAction } from "../../../lib/action-log";
import { allNetworks, mainnetNetworks, networkByChainId } from "../../../lib/networks";
import { defaultSalesState, isSalesState, salesStateOf } from "../../../lib/sales-switch";

export const runtime = "nodejs";

// The sales switch of every network (closed, team, open). Admin only, personal sign-in only: the shared access code
// never opens or closes sales. A change takes effect on the next voucher request.
export async function GET(req: Request) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  const db = await getDb();
  const rows = await Promise.all(
    [...allNetworks(), ...mainnetNetworks()].map(async (n) => ({ chainId: n.chain.id, network: n.chain.name, state: await salesStateOf(db, n), default: defaultSalesState(n) })),
  );
  return NextResponse.json({ networks: rows });
}

// POST { chainId, state: "closed" | "team" | "open", note } — the note says why and goes to the action log.
export async function POST(req: Request) {
  const a = await requireActor(req, "admin");
  if ("response" in a) return a.response;
  if (a.actor.via === "shared" || !a.actor.userId) return NextResponse.json({ error: "sign in with your own wallet to change the sales switch" }, { status: 403 });
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const net = typeof body.chainId === "number" ? networkByChainId(body.chainId) : undefined;
  if (!net) return NextResponse.json({ error: "unknown network" }, { status: 404 });
  if (!isSalesState(body.state)) return NextResponse.json({ error: 'state must be "closed", "team" or "open"' }, { status: 422 });
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length < 3 || note.length > 300) return NextResponse.json({ error: "a note of 3 to 300 characters saying why is required" }, { status: 422 });
  const db = await getDb();
  const before = await salesStateOf(db, net);
  if (before === body.state) return NextResponse.json({ ok: true, state: before, unchanged: true });
  await db
    .insert(networkSales)
    .values({ chainId: net.chain.id, state: body.state, note, updatedBy: a.actor.userId })
    .onConflictDoUpdate({ target: networkSales.chainId, set: { state: body.state, note, updatedBy: a.actor.userId, updatedAt: new Date() } });
  await logAction(db, a.actor, { action: "sales_switch", objectId: String(net.chain.id), before: { state: before }, after: { state: body.state }, note });
  return NextResponse.json({ ok: true, state: body.state });
}
