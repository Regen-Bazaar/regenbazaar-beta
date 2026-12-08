"use client";
// The sign-in Privy gives (email, Google or a wallet) as the site's "connect", without loading Privy where it is off.
import { createContext, useContext } from "react";

export type Eip1193 = { request(args: { method: string; params: unknown[] }): Promise<unknown> };

export interface PrivyLogin {
  ready: boolean;
  login: () => void;
  logout: () => Promise<void>;
  /** The signer of a wallet connected through Privy, or null when that address is not connected. */
  providerFor: (address: string) => Promise<Eip1193 | null>;
  /** Privy's window to connect one more wallet, keeping the sign-in. */
  connectOther: () => void;
}

export const PrivyLoginContext = createContext<PrivyLogin | null>(null);

/** Null when Privy is off (no app id): callers connect wallets through wagmi as before. */
export const usePrivyLogin = () => useContext(PrivyLoginContext);
