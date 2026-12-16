// The two read-only questions the watcher puts to the site (GET /api/watch/status and /api/watch/listing) and the two
// it puts to public DNS. Anything the site returns is validated before it reaches a message.
import type { Fetch } from "./rpc.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getJson(f: Fetch, url: string, headers?: Record<string, string>): Promise<{ ok: true; json: any } | { ok: false; why: string }> {
  let res: Response;
  try {
    res = await f(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(8000), redirect: "manual" });
  } catch {
    return { ok: false, why: "no answer (timeout or network)" };
  }
  if (res.status !== 200) return { ok: false, why: `HTTP ${res.status}` };
  try {
    return { ok: true, json: await res.json() };
  } catch {
    return { ok: false, why: "answer is not JSON" };
  }
}

export interface SiteStatus {
  recorder: { chainId: number; ageSec: number | null }[];
}
export async function siteStatus(f: Fetch, site: string): Promise<{ ok: true; status: SiteStatus } | { ok: false; why: string }> {
  const r = await getJson(f, `${site}/api/watch/status`);
  if (!r.ok) return r;
  const rec = r.json?.recorder;
  if (!Array.isArray(rec)) return { ok: false, why: "unexpected answer" };
  return {
    ok: true,
    status: {
      recorder: rec
        .filter((x: any) => Number.isInteger(x?.chainId))
        .map((x: any) => ({ chainId: x.chainId as number, ageSec: typeof x.ageSec === "number" ? x.ageSec : null })),
    },
  };
}

export type ListingAnswer =
  | { ok: true; listed: boolean; siteMade: boolean; submissionId?: string; onSaleFrom?: string }
  | { ok: false; why: string };

export async function siteListing(f: Fetch, site: string, chainId: number, uid: string): Promise<ListingAnswer> {
  const r = await getJson(f, `${site}/api/watch/listing?chain=${chainId}&uid=${uid}`);
  if (!r.ok) return r;
  const j = r.json;
  if (typeof j?.listed !== "boolean") return { ok: false, why: "unexpected answer" };
  const out: ListingAnswer = { ok: true, listed: j.listed, siteMade: j.siteMade === true };
  if (typeof j.submissionId === "string" && UUID.test(j.submissionId)) out.submissionId = j.submissionId.toLowerCase();
  if (typeof j.onSaleFrom === "string" && !Number.isNaN(Date.parse(j.onSaleFrom))) out.onSaleFrom = new Date(j.onSaleFrom).toISOString().slice(0, 16).replace("T", " ");
  return out;
}

/** The domain's name servers as public DNS (over HTTPS) sees them now. null = the lookup itself failed. */
export async function nameServers(f: Fetch, domain: string): Promise<string[] | null> {
  const r = await getJson(f, `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=NS`, { accept: "application/dns-json" });
  if (!r.ok || !Array.isArray(r.json?.Answer)) return null;
  const ns = r.json.Answer.filter((a: any) => a?.type === 2 && typeof a.data === "string").map((a: any) => String(a.data).toLowerCase().replace(/\.$/, ""));
  return ns.length ? [...new Set<string>(ns)].sort() : null;
}
