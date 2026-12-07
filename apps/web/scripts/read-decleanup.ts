// Read one DeCleanup cleanup as the site reads it (read-only, no database). The exact place is left out.
//   node --import tsx scripts/read-decleanup.ts celo-submission-v1 10
import { readCleanup } from "../src/lib/decleanup/read";
import { CLEANUP_SOURCES, isCleanupSource } from "../src/lib/decleanup/sources";

const [source, id] = process.argv.slice(2);
if (!isCleanupSource(source) || !id) {
  console.error(`usage: read-decleanup.ts <${Object.keys(CLEANUP_SOURCES).join(" | ")}> <cleanup id>`);
  process.exit(2);
}
const { lat: _lat, lon: _lon, ...record } = await readCleanup(source, id);
console.log(JSON.stringify(record, null, 2));
