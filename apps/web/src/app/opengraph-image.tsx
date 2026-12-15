import { ImageResponse } from "next/og";
import { and, desc, eq, inArray } from "drizzle-orm";
import { impactSubmissions, listings } from "@rb/db/schema";
import { getDb } from "../lib/db";
import { MUTED, OG_SIZE, OgFrame, emblemSrc, ogFonts } from "../lib/og";
import { sdgNumbers } from "../lib/sdg";
import { notHidden } from "../lib/hidden-impacts";
import { submissionInScope } from "../lib/network-scope";
import { currentNetwork } from "../lib/network-server";
import { DEFAULT_NETWORK_KEY, getNetwork } from "../lib/networks";

export const alt = "Regen Bazaar: you buy impact that already happened";
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default async function Image() {
  // Four emblems of impacts on sale, newest first; the picture works without them.
  let emblems: string[] = [];
  try {
    const db = await getDb();
    const net = await currentNetwork();
    const rows = await db
      .select({ id: impactSubmissions.id, domain: impactSubmissions.domain, tags: impactSubmissions.frameworkTags })
      .from(listings)
      .innerJoin(impactSubmissions, eq(listings.submissionId, impactSubmissions.id))
      .where(and(inArray(impactSubmissions.status, ["verified", "tokenized"]), notHidden(), submissionInScope(net, getNetwork(DEFAULT_NETWORK_KEY).chain.id)))
      .orderBy(desc(listings.createdAt))
      .limit(60);
    // One impact per area first, so the picture shows what the marketplace holds; then the newest of the rest.
    const unique = rows.filter((r, i) => rows.findIndex((x) => x.id === r.id) === i);
    const firstOfArea = unique.filter((r, i) => unique.findIndex((x) => x.domain === r.domain) === i);
    emblems = [...firstOfArea, ...unique.filter((r) => !firstOfArea.includes(r))]
      .slice(0, 4)
      .map((r) => emblemSrc({ seed: r.id, domain: r.domain, sdgs: sdgNumbers((r.tags as { sdg?: unknown } | null)?.sdg) }));
  } catch {}
  return new ImageResponse(
    (
      <OgFrame>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", maxWidth: 640 }}>
            <div style={{ display: "flex", fontFamily: "Acma", fontSize: 84, lineHeight: 1.04 }}>You buy impact that already happened</div>
            <div style={{ display: "flex", marginTop: 24, fontSize: 34, color: MUTED, lineHeight: 1.35 }}>The money goes straight to the people who created it.</div>
          </div>
          {emblems.length === 4 && (
            <div style={{ display: "flex", flexWrap: "wrap", width: 356, gap: 16 }}>
              {emblems.map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element -- next/og draws plain img
                <img key={i} src={src} width={170} height={170} style={{ borderRadius: 28 }} alt="" />
              ))}
            </div>
          )}
        </div>
      </OgFrame>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
