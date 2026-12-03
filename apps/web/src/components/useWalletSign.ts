"use client";
// Signing a confirmation with the signed-in team member's wallet (Sign-In with Ethereum, personal_sign: no fee,
// nothing on-chain). Used for approvals and for team actions that move money or power.
import { useCallback } from "react";
import { useAccount } from "wagmi";
import { stringToHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { DEFAULT_NETWORK_KEY, getNetwork } from "../lib/networks";
import { ACTION_STATEMENT, NONCE_TTL_MS, actionResource, teamActionText, type TeamAction } from "../lib/validator-constants";

const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

export function useWalletSign(signedInWallet: string | null | undefined) {
  const { address, connector } = useAccount();

  /** Signs one message naming `resources`; throws an Error with a sentence for the person when it cannot. */
  const sign = useCallback(
    async (o: { statement: string; resources: string[]; chainId?: number }) => {
      if (!address || !connector) throw new Error("Connect your team wallet to sign.");
      if (signedInWallet && address.toLowerCase() !== signedInWallet.toLowerCase()) {
        throw new Error(`Switch your wallet to ${short(signedInWallet)}, the one you signed in with.`);
      }
      const n = await fetch("/api/auth/nonce", { method: "POST" }).catch(() => null);
      if (!n?.ok) throw new Error("Could not start signing. Nothing was changed.");
      const { nonce } = (await n.json()) as { nonce: string };
      const now = new Date();
      const message = createSiweMessage({
        address,
        chainId: o.chainId ?? getNetwork(DEFAULT_NETWORK_KEY).chain.id,
        domain: window.location.host,
        nonce,
        uri: window.location.origin,
        version: "1",
        statement: o.statement,
        issuedAt: now,
        expirationTime: new Date(now.getTime() + NONCE_TTL_MS),
        resources: o.resources,
      });
      // Asked directly, as at sign-in: wagmi's signMessage would make a WalletConnect wallet switch networks.
      const provider = (await connector.getProvider()) as { request(args: { method: string; params: unknown[] }): Promise<unknown> };
      const signature = (await provider.request({ method: "personal_sign", params: [stringToHex(message), address] }).catch(() => {
        throw new Error("Not signed in the wallet. Nothing was changed.");
      })) as string;
      return { message, signature };
    },
    [address, connector, signedInWallet],
  );

  /** The `signed` field of a team action request. */
  const signAction = useCallback(
    async (a: TeamAction) => {
      const text = teamActionText(a);
      return { text, ...(await sign({ statement: ACTION_STATEMENT, resources: [actionResource(text)] })) };
    },
    [sign],
  );

  return { sign, signAction };
}
