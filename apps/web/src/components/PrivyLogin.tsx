"use client";
// The sign-in Privy gives (email, Google or a wallet) as the site's "connect", without loading Privy where it is off.
import { createContext, useContext } from "react";

export interface PrivyLogin {
  ready: boolean;
  login: () => void;
  logout: () => Promise<void>;
}

export const PrivyLoginContext = createContext<PrivyLogin | null>(null);

/** Null when Privy is off (no app id): callers connect wallets through wagmi as before. */
export const usePrivyLogin = () => useContext(PrivyLoginContext);
