import { ImageResponse } from "next/og";
import { eq } from "drizzle-orm";
import { impactSubmissions, listings } from "@rb/db/schema";
import { shareUnits, sumUnits } from "@rb/impact-engine";
import { getDb } from "../../../../lib/db";
import { clientIp, rateLimit } from "../../../../lib/rate-limit";
import { MUTED, OG_SIZE, OgFrame, OgTile, emblemSrc, ogFonts } from "../../../../lib/og";
import { AREA_CHIP, fmtQty, isArea, proofNumber } from "../../../../lib/impact-facts";
import { impactView } from "../../../../lib/impact-view";
import { sdgNumbers } from "../../../../lib/sdg";
import { isUuid } from "../../../../lib/uuid";

export const runtime = "nodejs";

// GET /api/share/<impact id>?editions=N — the picture a buyer shares: the impact and the size of a share of it.
// It is drawn from the impact and a number of editions only. It knows no wallet, so it carries no name and no level.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new Response("not found", { status: 404 });
  if (!rateLimit(`share:${clientIp(req)}`, 120, 3_600_000)) return new Response("too many requests", { status: 429 });
  const db = await getDb();
  const [s] = await db.select().from(impactSubmissions).where(eq(impactSubmissions.id, id)).limit(1);
  if (!s || !["verified", "tokenized"].includes(s.status)) return new Response("not found", { status: 404 });
  const [l] = await db.select({ max: listings.maxEditions }).from(listings).where(eq(listings.submissionId, id)).limit(1);
  const max = l?.max ?? 100;
  const asked = Number(new URL(req.url).searchParams.get("editions") ?? "1");
  const editions = Number.isInteger(asked) && asked >= 1 && asked <= max ? asked : 1;

  const units = sumUnits([shareUnits(s.extractedActions, editions / max)]).slice(0, 2);
  const view = impactView(s);
  const proof = proofNumber(view.proofLevel);
  const title = s.title.length > 70 ? `${s.title.slice(0, 68)}…` : s.title;
  const sdgs = sdgNumbers((s.frameworkTags as { sdg?: unknown } | null)?.sdg);

  return new ImageResponse(
    (
      <OgFrame>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", width: "100%", gap: 22 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- next/og draws plain img */}
            <img src={emblemSrc({ seed: s.id, domain: s.domain, sdgs })} width={150} height={150} style={{ borderRadius: 26 }} alt="" />
            <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
              <div style={{ display: "flex", fontFamily: "Acma", fontSize: 58, lineHeight: 1.05 }}>A share of impact that already happened</div>
              <div style={{ display: "flex", marginTop: 8, fontSize: 28, color: MUTED }}>{title}</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            {units.map((u) => (
              <OgTile key={u.actionType} num={fmtQty(u.amount)} label={u.noun} />
            ))}
            <OgTile num={String(editions)} label={`of ${max} editions`} />
            <div style={{ display: "flex", flexDirection: "column", marginLeft: 12, fontSize: 28, color: MUTED }}>
              <span>{isArea(s.domain) ? AREA_CHIP[s.domain] : "Impact"}</span>
              {proof ? <span>proof level {proof} of 4</span> : null}
            </div>
          </div>
        </div>
      </OgFrame>
    ),
    { ...OG_SIZE, fonts: await ogFonts(), headers: { "cache-control": "public, max-age=300" } },
  );
}
