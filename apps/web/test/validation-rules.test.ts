import { test } from "node:test";
import assert from "node:assert/strict";
import { payoutConfirmError, selfApprovalError, sharedCodeError } from "../src/lib/validation-rules";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const C = "0x" + "c".repeat(40);

test("self-approval: submitter, organisation and payout wallets are refused, case ignored", () => {
  assert.ok(selfApprovalError({ wallet: A }, { submittedBy: A.toUpperCase().replace("0X", "0x"), orgWallet: B, payoutWallet: B }));
  assert.ok(selfApprovalError({ wallet: A }, { submittedBy: B, orgWallet: A, payoutWallet: B }));
  assert.ok(selfApprovalError({ wallet: A }, { submittedBy: B, orgWallet: B, payoutWallet: A }));
  assert.equal(selfApprovalError({ wallet: C }, { submittedBy: A, orgWallet: B, payoutWallet: B }), null);
});

test("self-approval: no wallet (shared code) is handled elsewhere, empty fields never match", () => {
  assert.equal(selfApprovalError({ wallet: null }, { submittedBy: A, orgWallet: A, payoutWallet: A }), null);
  assert.equal(selfApprovalError({ wallet: A }, { submittedBy: null, orgWallet: null, payoutWallet: null }), null);
});

test("shared code is refused on generation 5 only", () => {
  assert.ok(sharedCodeError({ via: "shared" }, 5));
  assert.equal(sharedCodeError({ via: "shared" }, 4), null);
  assert.equal(sharedCodeError({ via: "session" }, 5), null);
});

test("payout wallet must be confirmed by the creator's own signature", () => {
  assert.ok(payoutConfirmError({ submitSignature: null, submittedBy: A, payoutWallet: A }));
  assert.ok(payoutConfirmError({ submitSignature: "0x1", submittedBy: null, payoutWallet: A }));
  assert.ok(payoutConfirmError({ submitSignature: "0x1", submittedBy: A, payoutWallet: B }));
  assert.equal(payoutConfirmError({ submitSignature: "0x1", submittedBy: A, payoutWallet: A }), null);
});
