// The light emblem of an impact: area tint, ring of UN goal colours, area icon, no text. Drawn by fixed code
// from the impact's own data, so the same impact always gives the same picture. Inputs are an id, an area key
// and goal numbers; no user text reaches the SVG.
import { SDG_COLORS } from "./sdg";

type Palette = { bg: [string, string]; dots: string[]; ink: string; icon: string };

// Icon paths on a 24 grid (same drawings as the interface icons).
const SPROUT = '<path d="M12 21V11"/><path d="M12 13C12 9 9 7 5 7c0 4 3 6 7 6z"/><path d="M12 11c0-4 3-6 7-6 0 4-3 6-7 6z"/>';
const PAW =
  '<path d="M12 13c-3 0-5 2.2-5 4.3 0 1.4 1.1 2.2 2.5 2.2 1 0 1.700-.5 2.5-.5s1.500.5 2.500.5c1.400 0 2.500-.8 2.500-2.200C17 15.200 15 13 12 13z"/><circle cx="6.5" cy="10.5" r="1.4"/><circle cx="10" cy="7" r="1.4"/><circle cx="14" cy="7" r="1.4"/><circle cx="17.5" cy="10.5" r="1.4"/>';
const CAP = '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.5V16c0 1.500 2.700 3 6 3s6-1.500 6-3v-4.500"/><path d="M22 9v6"/>';
const WALLET = '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1"/>';
const USERS =
  '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.500 2.700-6 6-6s6 2.500 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16.500 14.200c2.800.3 4.500 2.400 4.500 5.800"/>';
const HEART = '<path d="M12 20s-7-4.300-7-9.500A3.800 3.800 0 0 1 12 8a3.800 3.800 0 0 1 7 2.500C19 15.700 12 20 12 20z"/>';
const TOKEN = '<path d="M12 3l7.800 4.500v9L12 21l-7.800-4.500v-9z"/><path d="M9 12l2 2 4-4"/>';

const PALETTES: Record<string, Palette> = {
  environment: { bg: ["#e3ecd8", "#c8dcbd"], dots: ["#6fbf73", "#3e8e5a", "#8fbf7f", "#d8b85a"], ink: "#2f5a2b", icon: SPROUT },
  animal_welfare: { bg: ["#f6ead2", "#ecd6ad"], dots: ["#e0a458", "#d8b85a", "#c98f4a", "#f2c98a"], ink: "#7a5520", icon: PAW },
  education: { bg: ["#e4e7f7", "#cdd3f0"], dots: ["#7f8cff", "#4a56c9", "#b3bbff", "#d8b85a"], ink: "#353d96", icon: CAP },
  poverty: { bg: ["#f7e3d8", "#efcbb8"], dots: ["#e07a5f", "#b5523a", "#f2b8a2", "#d8b85a"], ink: "#7a3423", icon: WALLET },
  social: { bg: ["#dcefee", "#bfe0df"], dots: ["#5cc3c9", "#2f8c92", "#a6e3e6", "#d8b85a"], ink: "#1f5c60", icon: USERS },
  health: { bg: ["#f7e0e7", "#efc6d3"], dots: ["#e0708f", "#b54365", "#f2b3c5", "#d8b85a"], ink: "#7a2742", icon: HEART },
};
// An impact filed under no area (scored before areas existed).
const NEUTRAL: Palette = { bg: ["#efe7d0", "#e2d6b4"], dots: ["#d8b85a", "#bd9e48", "#c9b98a", "#8fbf7f"], ink: "#4f3d2c", icon: TOKEN };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// mulberry32: small deterministic generator.
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface EmblemInput {
  seed: string; // the impact's id
  domain?: string | null;
  sdgs: number[]; // goal numbers; unknown numbers are skipped
  muted?: boolean; // a withdrawn impact: grey
}

/** Inner SVG markup on a 100 x 100 grid. `uid` keeps the gradient id unique when several emblems share a page. */
export function emblemMarkup(input: EmblemInput, uid = "e"): string {
  const pal = PALETTES[input.domain ?? ""] ?? NEUTRAL;
  const rand = rng(hash(input.seed));
  const id = `emb-${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  let s = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pal.bg[0]}"/><stop offset="1" stop-color="${pal.bg[1]}"/></linearGradient></defs><rect width="100" height="100" fill="url(#${id})"/>`;
  for (let i = 0; i < 16; i++) {
    const cx = (rand() * 100).toFixed(1);
    const cy = (rand() * 100).toFixed(1);
    const r = (2 + rand() * 9).toFixed(1);
    const fill = pal.dots[Math.floor(rand() * pal.dots.length)];
    const o = (0.18 + rand() * 0.3).toFixed(2);
    s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="${o}"/>`;
  }
  const goals = input.sdgs.filter((n) => SDG_COLORS[n]).slice(0, 8);
  if (goals.length === 0) {
    s += `<circle cx="50" cy="50" r="27" fill="none" stroke="${pal.ink}" stroke-opacity="0.35" stroke-width="5"/>`;
  } else if (goals.length === 1) {
    s += `<circle cx="50" cy="50" r="27" fill="none" stroke="${SDG_COLORS[goals[0]]}" stroke-width="5"/>`;
  } else {
    const seg = (Math.PI * 2) / goals.length;
    const gap = 0.16;
    const p = (a: number) => `${(50 + 27 * Math.cos(a)).toFixed(2)} ${(50 + 27 * Math.sin(a)).toFixed(2)}`;
    goals.forEach((n, i) => {
      const a0 = -Math.PI / 2 + i * seg + gap / 2;
      const a1 = a0 + seg - gap;
      s += `<path d="M${p(a0)} A27 27 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}" fill="none" stroke="${SDG_COLORS[n]}" stroke-width="5" stroke-linecap="round"/>`;
    });
  }
  s += `<g transform="translate(38 38)" fill="none" stroke="${pal.ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${pal.icon}</g>`;
  return input.muted ? `<g style="filter:grayscale(1)" opacity="0.7">${s}</g>` : s;
}

/** A complete SVG file (token picture, share pictures). */
export function renderEmblemSvg(input: EmblemInput, size = 1000): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">${emblemMarkup(input)}</svg>`;
}
