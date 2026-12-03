// Test helper: a validator's signed approval, as the review page makes it (not a test file itself).
import { createSiweMessage } from "viem/siwe";
import type { privateKeyToAccount } from "viem/accounts";
import { issueNonce } from "../src/lib/validator-auth";
import { DEFAULT_NETWORK_KEY, getNetwork } from "../src/lib/networks";
import { APPROVE_STATEMENT, approvalDecision, approvalResource } from "../src/lib/validator-constants";

type Account = ReturnType<typeof privateKeyToAccount>;

export async function signApproval(
  account: Account,
  impact: { id: string; proofLevel?: string | null; chainId?: number | null; submitSignature?: string | null },
  o: { proofLevel?: string; esm?: number; partnerId?: string; chainId?: number; statement?: string; nonce?: string; decision?: string } = {},
) {
  const decision =
    o.decision ??
    approvalDecision({
      submissionId: impact.id,
      proofLevel: o.proofLevel ?? impact.proofLevel ?? null,
      esm: o.esm ?? null,
      partnerId: o.partnerId ?? null,
      creatorSignature: impact.submitSignature ?? null,
    });
  const now = new Date();
  const message = createSiweMessage({
    address: account.address,
    chainId: o.chainId ?? impact.chainId ?? getNetwork(DEFAULT_NETWORK_KEY).chain.id,
    domain: "app.regenbazaar.com",
    nonce: o.nonce ?? (await issueNonce()),
    uri: "https://app.regenbazaar.com",
    version: "1",
    statement: o.statement ?? APPROVE_STATEMENT,
    resources: [approvalResource(decision)],
    issuedAt: now,
    expirationTime: new Date(now.getTime() + 300_000),
  });
  return { decision, message, signature: await account.signMessage({ message }) };
}
