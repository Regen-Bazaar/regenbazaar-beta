"use client";

import dynamic from "next/dynamic";
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { wagmiConfig } from "../lib/wagmi";
import { PRIVY_ENABLED } from "../lib/privy";
import { NetworkProvider } from "./NetworkProvider";
import type { NetworkKey } from "../lib/networks";

// Email and social sign-in (Privy) only when its app id is set at build time; its code is a separate chunk.
const PrivyProviders = PRIVY_ENABLED ? dynamic(() => import("./PrivyProviders")) : null;

export function Providers({ networkKey, children }: { networkKey: NetworkKey; children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  if (PrivyProviders) {
    return (
      <PrivyProviders networkKey={networkKey} queryClient={queryClient}>
        <NetworkProvider networkKey={networkKey}>{children}</NetworkProvider>
      </PrivyProviders>
    );
  }
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <NetworkProvider networkKey={networkKey}>{children}</NetworkProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
