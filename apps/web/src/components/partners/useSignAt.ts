"use client";

// Signing with one named wallet: the signed-in one, even when the browser's connected account is another (email
// sign-in keeps its own wallet). Shared by the join page and the cabinet.
import { useCallback } from "react";
import { useAccount } from "wagmi";
import { getAddress, isAddress, stringToHex } from "viem";
import { usePrivyLogin, type Eip1193 } from "../PrivyLogin";

const short = (w: string) => {
  const a = isAddress(w, { strict: false }) ? getAddress(w) : w;
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
};
export const CLOSED = "You closed the request in your wallet. Nothing was signed and nothing changed.";

export function useSignAt() {
  const { address, connector } = useAccount();
  const privy = usePrivyLogin();
  /** Resolves the wallet at `expected`, and returns what signs a plain message with it. */
  return useCallback(
    async (expected: string, wrong: (got: string) => string) => {
      let provider = privy ? await privy.providerFor(expected) : null;
      if (!provider) {
        if (address?.toLowerCase() === expected.toLowerCase() && connector) provider = (await connector.getProvider()) as Eip1193;
        else if (privy) {
          privy.connectOther();
          throw new Error(`Connect ${short(expected)} in your wallet, then press the button again.`);
        } else if (!address) throw new Error("Connect your wallet to sign.");
        else throw new Error(wrong(short(address)));
      }
      const account = getAddress(expected);
      const signer = provider;
      return {
        account,
        sign: async (message: string) =>
          (await signer.request({ method: "personal_sign", params: [stringToHex(message), account] }).catch(() => {
            throw new Error(CLOSED);
          })) as string,
      };
    },
    [address, connector, privy],
  );
}
