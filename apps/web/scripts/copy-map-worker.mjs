// Copies the map library's worker script into public/vendor so the site serves it itself (same origin, no CDN).
// MapLibre 6 ships the worker as its own file and looks for it next to its module, which a bundle does not keep.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const from = join(dirname(require.resolve("maplibre-gl/package.json")), "dist", "maplibre-gl-worker.mjs");
const dir = join(root, "public", "vendor");
mkdirSync(dir, { recursive: true });
copyFileSync(from, join(dir, "maplibre-gl-worker.mjs"));
console.log("map worker copied to public/vendor/maplibre-gl-worker.mjs");
