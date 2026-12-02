import { ImageResponse } from "next/og";
import { getDb } from "../../../lib/db";
import { nameKey } from "../../../lib/board-constants";
import { profileByKey } from "../../../lib/board-profile";
import { buyerProgress } from "../../../lib/purchase-record/progress";
import { MUTED, OG_SIZE, OgFrame, OgTile, ogFonts } from "../../../lib/og";
import { AREA_CHIP, fmtQty } from "../../../lib/impact-facts";

export const alt = "A buyer on Regen Bazaar";
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamic = "force-dynamic";

// Link picture of a buyer who joined the boards: the name they chose, what their share adds up to, their levels.
// A name that is not on the boards gets the plain card: no name, no level.
export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const fonts = await ogFonts();
  const db = await getDb();
  let key = "";
  try {
    key = nameKey(decodeURIComponent((await params).name));
  } catch {}
  const profile = key && key.length <= 24 ? await profileByKey(db, key) : null;
  if (!profile) {
    return new ImageResponse(
      (
        <OgFrame>
          <div style={{ display: "flex", alignItems: "center", fontFamily: "Acma", fontSize: 84, lineHeight: 1.04, maxWidth: 800 }}>Impact that already happened</div>
        </OgFrame>
      ),
      { ...size, fonts },
    );
  }
  const p = await buyerProgress(db, profile.wallet);
  const levels = p.levels.filter((l) => l.level > 0).slice(0, 3);
  return new ImageResponse(
    (
      <OgFrame>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", width: "100%", gap: 26 }}>
          <div style={{ display: "flex", fontFamily: "Acma", fontSize: 68, lineHeight: 1.05 }}>{profile.displayName} owns impact that already happened</div>
          <div style={{ display: "flex", gap: 18 }}>
            {p.units.slice(0, 3).map((u) => (
              <OgTile key={u.actionType} num={fmtQty(u.amount)} label={u.noun} />
            ))}
          </div>
          <div style={{ display: "flex", gap: 28, fontSize: 30, color: MUTED }}>
            {levels.map((l) => (
              <span key={l.area}>
                {AREA_CHIP[l.area]} level {l.level}
              </span>
            ))}
            {p.editionsRetired > 0 ? <span>{p.editionsRetired} retired</span> : null}
          </div>
        </div>
      </OgFrame>
    ),
    { ...size, fonts },
  );
}
