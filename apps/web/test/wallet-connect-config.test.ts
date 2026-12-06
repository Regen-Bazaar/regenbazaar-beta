import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Regression (06.12.2026): with Privy on, the site's own WalletConnect connector started a second WalletConnect core
// (2.21) next to Privy's (2.26) and phone pairing by QR failed in Privy's window. The connector must stay off then.
test("the site's own WalletConnect connector is built only when Privy is off", () => {
  const src = readFileSync(new URL("../src/lib/wagmi.ts", import.meta.url), "utf8");
  assert.match(src, /OWN_WALLETCONNECT\s*=\s*WALLETCONNECT_PROJECT_ID !== "" && isBrowser && !PRIVY_ENABLED/);
  assert.match(src, /\.\.\.\(OWN_WALLETCONNECT\s*\?/);
  assert.doesNotMatch(src, /\(WALLETCONNECT_PROJECT_ID && isBrowser/);
});
