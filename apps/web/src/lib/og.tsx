import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactNode } from "react";
import { LOGO_PATHS } from "../components/Logo";
import { renderEmblemSvg, type EmblemInput } from "./emblem";

// Link-preview images (Open Graph / X cards), rendered with next/og. Fonts are read from public/fonts; the
// standalone Docker image runs from the repo root, `next dev` from apps/web, so both locations are tried.
export const OG_SIZE = { width: 1200, height: 630 };

async function font(file: string): Promise<Buffer> {
  for (const dir of [join(process.cwd(), "public/fonts"), join(process.cwd(), "apps/web/public/fonts")]) {
    try {
      return await readFile(join(dir, file));
    } catch {}
  }
  throw new Error(`og font not found: ${file}`);
}

export async function ogFonts() {
  const [acma, eb] = await Promise.all([font("pp-acma.ttf"), font("eb-garamond.ttf")]);
  return [
    { name: "Acma", data: acma, weight: 400 as const, style: "normal" as const },
    { name: "EB", data: eb, weight: 400 as const, style: "normal" as const },
  ];
}

// Light paper look, as the site (redesign phase 6). Names are kept from the earlier dark frame.
export const INK = "#25150d";
export const PAPER = "#f5efdc";
export const SURFACE = "#fffbef";
export const GOLD = "#654d10"; // accent ink: readable on paper
export const MUTED = "#4f3d2c";
export const GREEN = "#3f6c3b";
export const LINE = "rgba(37,21,13,0.18)";

/** The impact's emblem as a picture source for next/og. Built from the id, the area and goal numbers only. */
export function emblemSrc(input: EmblemInput): string {
  return `data:image/svg+xml;base64,${Buffer.from(renderEmblemSvg(input, 400)).toString("base64")}`;
}

/** One number with its label, as the tiles of the site. */
export function OgTile({ num, label }: { num: string; label: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 250, height: 170, borderRadius: 24, border: `2px solid ${LINE}`, backgroundColor: SURFACE }}>
      <div style={{ display: "flex", fontFamily: "Acma", fontSize: 64, lineHeight: 1 }}>{num}</div>
      <div style={{ display: "flex", marginTop: 10, fontSize: 26, color: MUTED }}>{label}</div>
    </div>
  );
}

/** Brand frame: paper background, logo top-left, address and "Test version" at the bottom. */
export function OgFrame({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", padding: "56px 64px", backgroundColor: PAPER, color: INK, fontFamily: "EB" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <svg width="92" height="40" viewBox="0 0 73 32" fill={INK}>
          {LOGO_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
        <div style={{ display: "flex", fontFamily: "Acma", fontSize: 36 }}>Regen Bazaar</div>
      </div>
      <div style={{ display: "flex", flex: 1 }}>{children}</div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 26, color: MUTED }}>
        <span>app.regenbazaar.com</span>
        <span>Test version</span>
      </div>
    </div>
  );
}
