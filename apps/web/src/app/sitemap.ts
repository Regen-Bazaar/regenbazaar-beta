import type { MetadataRoute } from "next";
import { and, eq, inArray, max } from "drizzle-orm";
import { impactSubmissions, organizations } from "@rb/db/schema";
import { getDb } from "../lib/db";
import { PUBLIC_STATUSES } from "../lib/impact-page";
import { notHidden } from "../lib/hidden-impacts";
import { submissionInScope } from "../lib/network-scope";
import { currentNetwork } from "../lib/network-server";
import { DEFAULT_NETWORK_KEY, getNetwork } from "../lib/networks";
import { publicPartners } from "../lib/partners";
import { siteUrl } from "../lib/site";

export const dynamic = "force-dynamic";

const STATIC = ["/", "/marketplace", "/tokenize", "/methodology", "/leaderboard", "/partners", "/roadmap", "/guide", "/qf-guide", "/qf-guide/ru", "/terms", "/privacy"];

// Every public impact page (verified or tokenized, not a hidden test copy), the creators behind them and public
// partners. Impacts that are sold out or not on sale are only reachable here and from creator pages.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const db = await getDb();
  const net = await currentNetwork();
  const impacts = await db
    .select({ id: impactSubmissions.id, updatedAt: impactSubmissions.updatedAt })
    .from(impactSubmissions)
    .where(and(inArray(impactSubmissions.status, PUBLIC_STATUSES as ("verified" | "tokenized")[]), notHidden(), submissionInScope(net, getNetwork(DEFAULT_NETWORK_KEY).chain.id)));
  const creators = await db
    .select({ slug: organizations.slug, updatedAt: max(impactSubmissions.updatedAt) })
    .from(organizations)
    .innerJoin(impactSubmissions, eq(impactSubmissions.orgId, organizations.id))
    .where(and(inArray(impactSubmissions.status, PUBLIC_STATUSES as ("verified" | "tokenized")[]), notHidden(), submissionInScope(net, getNetwork(DEFAULT_NETWORK_KEY).chain.id)))
    .groupBy(organizations.slug);
  const partners = await publicPartners(db);

  return [
    ...STATIC.map((p) => ({ url: siteUrl(p) })),
    ...impacts.map((r) => ({ url: siteUrl(`/submission/${r.id}`), lastModified: r.updatedAt })),
    ...creators.map((r) => ({ url: siteUrl(`/creator/${encodeURIComponent(r.slug)}`), lastModified: r.updatedAt ?? undefined })),
    ...partners.map((p) => ({ url: siteUrl(`/partners/${encodeURIComponent(p.slug)}`) })),
  ];
}
