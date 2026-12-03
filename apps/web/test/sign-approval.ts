// Test helpers: a validator's signed approval and an admin's signed team action, as the pages make them (not a test file).
import { createSiweMessage } from "viem/siwe";
import type { privateKeyToAccount } from "viem/accounts";
import { issueNonce } from "../src/lib/validator-auth";
import { DEFAULT_NETWORK_KEY, getNetwork } from "../src/lib/networks";
import { ACTION_STATEMENT, APPROVE_STATEMENT, actionResource, approvalDecision, approvalResource, teamActionText, type TeamAction } from "../src/lib/validator-constants";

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

/** The `signed` field of a team action request, as the team and partner pages make it. */
export async function signTeamAction(account: Account, action: TeamAction, o: { nonce?: string; text?: string; statement?: string } = {}) {
  const text = o.text ?? teamActionText(action);
  const now = new Date();
  const message = createSiweMessage({
    address: account.address,
    chainId: getNetwork(DEFAULT_NETWORK_KEY).chain.id,
    domain: "app.regenbazaar.com",
    nonce: o.nonce ?? (await issueNonce()),
    uri: "https://app.regenbazaar.com",
    version: "1",
    statement: o.statement ?? ACTION_STATEMENT,
    resources: [actionResource(text)],
    issuedAt: now,
    expirationTime: new Date(now.getTime() + 300_000),
  });
  return { text, message, signature: await account.signMessage({ message }) };
}
