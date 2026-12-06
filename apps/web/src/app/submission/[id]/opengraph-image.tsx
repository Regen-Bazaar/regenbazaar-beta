import { ImageResponse } from "next/og";
import { eq } from "drizzle-orm";
import { impactSubmissions, organizations } from "@rb/db/schema";
import { getDb } from "../../../lib/db";
import { GOLD, LINE, MUTED, OG_SIZE, OgFrame, SURFACE, emblemSrc, ogFonts } from "../../../lib/og";
import { impactView } from "../../../lib/impact-view";
import { AREA_CHIP, impactFacts, isArea, proofNumber } from "../../../lib/impact-facts";
import { sdgNumbers } from "../../../lib/sdg";
import { isUuid } from "../../../lib/uuid";

export const alt = "Impact on Regen Bazaar";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const [row] = isUuid(id)
    ? await db
        .select({ s: impactSubmissions, orgName: organizations.name })
        .from(impactSubmissions)
        .innerJoin(organizations, eq(impactSubmissions.orgId, organizations.id))
        .where(eq(impactSubmissions.id, id))
        .limit(1)
    : [];
  const fonts = await ogFonts();
  // An impact that is not verified stays private: its picture names nothing.
  if (!row || !["verified", "tokenized"].includes(row.s.status)) {
    return new ImageResponse(
      (
        <OgFrame>
          <div style={{ display: "flex", alignItems: "center", gap: 56, width: "100%" }}>
            <div style={{ display: "flex", width: 280, height: 280, borderRadius: 40, border: `3px dashed ${LINE}`, backgroundColor: "#ede4c9", alignItems: "center", justifyContent: "center" }}>
              <svg width="120" height="120" viewBox="0 0 24 24" fill="none" stroke={MUTED} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="5" y="11" width="14" height="9" rx="2" />
                <path d="M8 11V8a4 4 0 0 1 8 0v3" />
              </svg>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", fontFamily: "Acma", fontSize: 84, lineHeight: 1.04, maxWidth: 560 }}>Impact on Regen Bazaar</div>
              <div style={{ display: "flex", marginTop: 20, fontSize: 34, color: MUTED }}>This impact is not public yet.</div>
            </div>
          </div>
        </OgFrame>
      ),
      { ...size, fonts },
    );
  }
  const view = impactView(row.s);
  const facts = impactFacts(row.s.ivResult).slice(0, 2);
  const sdgs = sdgNumbers((row.s.frameworkTags as { sdg?: unknown } | null)?.sdg);
  const title = row.s.title.length > 80 ? `${row.s.title.slice(0, 78)}…` : row.s.title;
  const proof = proofNumber(view.proofLevel);
  const area = isArea(row.s.domain) ? AREA_CHIP[row.s.domain] : "Impact";

  return new ImageResponse(
    (
      <OgFrame>
        <div style={{ display: "flex", alignItems: "center", gap: 48, width: "100%" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- next/og draws plain img */}
          <img src={emblemSrc({ seed: row.s.id, domain: row.s.domain, sdgs })} width={300} height={300} style={{ borderRadius: 44 }} alt="" />
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <div style={{ display: "flex", fontSize: 28, color: GOLD }}>
              {area}
              {proof ? `, proof level ${proof} of 4` : ""}
            </div>
            <div style={{ display: "flex", marginTop: 10, fontFamily: "Acma", fontSize: 54, lineHeight: 1.08 }}>{title}</div>
            <div style={{ display: "flex", marginTop: 14, fontSize: 30, color: MUTED }}>by {row.orgName}</div>
            <div style={{ display: "flex", gap: 14, marginTop: 24 }}>
              {facts.map((f) => (
                <div key={f.actionType} style={{ display: "flex", fontSize: 28, padding: "8px 18px", borderRadius: 14, border: `2px solid ${LINE}`, backgroundColor: SURFACE }}>
                  {f.num} {f.noun}
                </div>
              ))}
            </div>
          </div>
        </div>
      </OgFrame>
    ),
    { ...size, fonts },
  );
}
