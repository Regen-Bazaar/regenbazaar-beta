import { ImageResponse } from "next/og";
import { GOLD, MUTED, OG_SIZE, OgFrame, ogFonts } from "../lib/og";

export const alt = "Regen Bazaar: you buy impact that already happened";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    (
      <OgFrame>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", maxWidth: 980 }}>
          <div style={{ display: "flex", flexWrap: "wrap", fontFamily: "Acma", fontSize: 84, lineHeight: 1.06 }}>
            You buy impact that&nbsp;<span style={{ color: GOLD }}>already happened.</span>
          </div>
          <div style={{ display: "flex", marginTop: 28, fontSize: 32, color: MUTED, lineHeight: 1.4 }}>
            The money goes straight to the people who created it, and they put it into the next piece of work.
          </div>
        </div>
      </OgFrame>
    ),
    { ...size, fonts: await ogFonts() },
  );
}
