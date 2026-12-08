"use client";
// Loaded only when NEXT_PUBLIC_PRIVY_APP_ID is set (see Providers). Privy's own wagmi config: Privy supplies the
// connectors (the embedded wallet made at email sign-in, and outside wallets through its window).
import { PrivyProvider, usePrivy, useWallets } from "@privy-io/react-auth";
import { WagmiProvider, createConfig } from "@privy-io/wagmi";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { http, type Chain } from "viem";
import { useMemo, type ReactNode } from "react";
import { PRIVY_APP_ID } from "../lib/privy";
import { WALLETCONNECT_PROJECT_ID } from "../lib/wagmi";
import { allNetworks, getNetwork, type NetworkKey } from "../lib/networks";
import { PrivyLoginContext } from "./PrivyLogin";

const chains = allNetworks().map((n) => n.chain) as [Chain, ...Chain[]];
const config = createConfig({
  chains,
  transports: Object.fromEntries(chains.map((c) => [c.id, http(c.rpcUrls.default.http[0])])),
  ssr: true,
});

function Login({ children }: { children: ReactNode }) {
  const { ready, login, logout, connectWallet } = usePrivy();
  const { wallets } = useWallets();
  const value = useMemo(
    () => ({
      ready,
      login: () => login(),
      logout,
      providerFor: async (address: string) => {
        const w = wallets.find((x) => x.address.toLowerCase() === address.toLowerCase());
        return w ? await w.getEthereumProvider() : null;
      },
      connectOther: () => connectWallet(),
    }),
    [ready, login, logout, connectWallet, wallets],
  );
  return <PrivyLoginContext.Provider value={value}>{children}</PrivyLoginContext.Provider>;
}

export default function PrivyProviders({ networkKey, queryClient, children }: { networkKey: NetworkKey; queryClient: QueryClient; children: ReactNode }) {
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        // Login methods (email, Google, wallets) are chosen in the Privy dashboard, so turning one on needs no deploy.
        appearance: { theme: "light", accentColor: "#1f5d3f", logo: "/apple-icon.png", landingHeader: "Sign in to Regen Bazaar", showWalletLoginFirst: false },
        // Everyone who signs in without a wallet gets one: an ordinary account whose key Privy keeps split, which the
        // person can export. Payouts and signatures use it like any wallet.
        embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" } },
        defaultChain: getNetwork(networkKey).chain,
        supportedChains: chains,
        ...(WALLETCONNECT_PROJECT_ID ? { walletConnectCloudProjectId: WALLETCONNECT_PROJECT_ID } : {}),
      }}
    >
      <QueryClientProvider client={queryClient}>
        <WagmiProvider config={config}>
          <Login>{children}</Login>
        </WagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}
