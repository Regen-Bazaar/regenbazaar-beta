"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useAccount, useSwitchChain } from "wagmi";
import { enabledNetworks } from "../lib/networks";
import { setNetworkCookie, useNetwork } from "./NetworkProvider";
import { Icon } from "./ui/Icon";

/** Under the app bar on every page: the connected wallet is on another network than the one the site shows. */
export function WrongNetworkBanner() {
  const site = useNetwork();
  const router = useRouter();
  const path = usePathname() ?? "";
  const toDo = path.startsWith("/tokenize") ? "send an impact" : /^\/(partner|verify|my-impacts)(\/|$)/.test(path) ? "sign" : "buy";
  const { isConnected, chainId, chain } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  const [failed, setFailed] = useState(false);
  const [moving, start] = useTransition();
  if (!isConnected || !chainId || chainId === site.chain.id) return null;
  const walletNet = enabledNetworks().find((n) => n.chain.id === chainId);
  const walletName = walletNet?.chain.name ?? chain?.name ?? "another network";
  return (
    <div className="topnote" role="status">
      <div className="page-wrap topnote-in">
        <Icon name="switch" />
        <div>
          <b>Your wallet is on {walletName}</b>
          <span>
            This page shows {site.chain.name}. Switch the wallet to {toDo} here.
            {failed ? " The wallet did not switch: choose the network inside the wallet." : ""}
          </span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary btn-sm" disabled={isPending} onClick={() => switchChain({ chainId: site.chain.id }, { onError: () => setFailed(true), onSuccess: () => setFailed(false) })}>
              {isPending ? "Confirm in your wallet…" : `Switch to ${site.chain.name}`}
            </button>
            {walletNet && (
              <button
                type="button"
                className="textlink"
                disabled={moving}
                onClick={() => {
                  setNetworkCookie(walletNet.key);
                  start(() => router.refresh());
                }}
              >
                Show {walletNet.chain.name} instead
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
