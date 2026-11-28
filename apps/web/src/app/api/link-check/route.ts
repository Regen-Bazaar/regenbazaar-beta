import { NextResponse } from "next/server";
import { checkProofLink, parseProofLinks, type PageReading } from "@rb/pipeline";
import { clientIp, rateLimit } from "../../../lib/rate-limit";

export const runtime = "nodejs";

const PER_IP_PER_HOUR = 40;
const GLOBAL_PER_HOUR = 400;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// POST /api/link-check { url, periodStart?, periodEnd? } — public, used by the tokenize form before sending.
// Says whether our server can open one proof link and whether a date on the page fits the period. The fetch is the
// same guarded one validators use (https only, private addresses blocked, time and size limits). No AI reads the page,
// nothing is stored, and the answer carries no page content: a state and at most one date.
export async function POST(req: Request) {
  if (!rateLimit(`lnk:${clientIp(req)}`, PER_IP_PER_HOUR, 3_600_000) || !rateLimit("lnk:all", GLOBAL_PER_HOUR, 3_600_000)) {
    return NextResponse.json({ error: "too many checks, please try again later" }, { status: 429 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  const links = parseProofLinks(typeof body.url === "string" ? [body.url] : null);
  if (!links.ok || links.value.length !== 1) return NextResponse.json({ error: "url must be one https link" }, { status: 422 });
  const date = (v: unknown) => (typeof v === "string" && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined);
  const periodStart = date(body.periodStart);
  const periodEnd = date(body.periodEnd);

  let page: PageReading | undefined;
  const result = await checkProofLink(links.value[0], { actions: [], periodStart, periodEnd }, { onPage: (p) => (page = p) });
  const has = (code: string) => result.flags.some((f) => f.code === code);
  if (has("unreachable")) return NextResponse.json({ state: "closed" });
  if (has("date_out_of_period") && page?.facts.dates.length) {
    const start = periodStart ?? periodEnd!;
    const first = page.facts.dates[0];
    const last = page.facts.dates[page.facts.dates.length - 1];
    const early = last < start;
    return NextResponse.json({ state: "outside", date: early ? last : first, side: early ? "early" : "late" });
  }
  if (has("date_in_period")) return NextResponse.json({ state: "ok" });
  if (has("date_not_found")) return NextResponse.json({ state: "no_date" });
  return NextResponse.json({ state: "ok" });
}
