import assert from "node:assert/strict";
import { test } from "node:test";
import { keccak256, toBytes, toFunctionSelector } from "viem";
import { GET_ATTESTATION, ROLE_NAMES, SELECTORS, SELECTOR_SIGNATURE, SIGNATURE, TOPIC } from "../src/events.ts";

test("every event topic is the keccak of its signature", () => {
  for (const [name, sig] of Object.entries(SIGNATURE)) assert.equal(TOPIC[name as keyof typeof TOPIC], keccak256(toBytes(sig)), name);
});
test("every role hash is the keccak of its name", () => {
  for (const [hash, name] of Object.entries(ROLE_NAMES)) {
    if (name === "DEFAULT_ADMIN_ROLE") assert.equal(hash, "0x" + "0".repeat(64));
    else assert.equal(hash, keccak256(toBytes(name)), name);
  }
});
test("every selector is the selector of its signature", () => {
  for (const [sel, sig] of Object.entries(SELECTOR_SIGNATURE)) {
    assert.equal(toFunctionSelector(sig), sel, sig);
    assert.equal(SELECTORS[sel], sig.split("(")[0]);
  }
});
test("a record is read with EAS getAttestation", () => {
  assert.equal(GET_ATTESTATION, toFunctionSelector("getAttestation(bytes32)"));
});
