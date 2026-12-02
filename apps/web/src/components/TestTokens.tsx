"use client";

import { useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from "wagmi";
import { parseUnits } from "viem";
import { erc20Abi, feeOverrides } from "../lib/chain";
import { payCoin } from "../lib/networks";
import { NO_WALLET_HINT } from "../lib/wallet";
import { useNetwork } from "./NetworkProvider";
import { useConnectWallet } from "./useConnectWallet";
import { ErrorNote } from "./ErrorNote";
import { Icon } from "./ui/Icon";

/** Testnet stand-in token only: one banner that lets a demo buyer mint themselves enough to try a purchase. */
/** `link`: one text link under the buy button instead of the banner. */
export function TestTokens({ link = false }: { link?: boolean } = {}) {
  const net = useNetwork();
  const chain = net.chain;
  const SALE_CURRENCY = payCoin(net); // revision 4 pays in a real test stablecoin: no one-tap stand-in
  const { address, isConnected, chainId } = useAccount();
  const publicClient = usePublicClient({ chainId: chain.id });
  const { connectAny } = useConnectWallet();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  if (!SALE_CURRENCY.testMint) return null;

  async function getTestTokens() {
    if (!isConnected || !address) {
      if (!connectAny()) setMsg(NO_WALLET_HINT);
      return;
    }
    setMsg("");
    setBusy(true);
    try {
      if (chainId !== chain.id) await switchChainAsync({ chainId: chain.id });
      const hash = await writeContractAsync({
        address: SALE_CURRENCY.address,
        abi: erc20Abi,
        functionName: "mint",
        args: [address, parseUnits("100", SALE_CURRENCY.decimals)],
        chainId: chain.id,
        ...(await feeOverrides(publicClient)),
      });
      setMsg(`Minting 100 ${SALE_CURRENCY.symbol}…`);
      await publicClient?.waitForTransactionReceipt({ hash });
      setMsg(`100 ${SALE_CURRENCY.symbol} received`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "mint failed");
    } finally {
      setBusy(false);
    }
  }

  if (link) {
    return (
      <div className="flex flex-col items-center">
        <button type="button" onClick={getTestTokens} disabled={busy} className="textlink">
          <Icon name="drop" />
          {busy ? "Confirm in wallet…" : `Get 100 test ${SALE_CURRENCY.symbol}`}
        </button>
        {msg && <ErrorNote text={msg} className="w-full text-center text-sm text-muted" />}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-line-strong bg-accent-tint px-5 py-4">
      <p className="text-muted">
        <b className="text-fg">Need test {SALE_CURRENCY.symbol}?</b> Mint 100 to your wallet in one click. It is a
        testnet stand-in for Paxos USDG, with no monetary value.
      </p>
      <button onClick={getTestTokens} disabled={busy} className="btn btn-secondary btn-sm">
        {busy ? "Confirm in wallet…" : `Get 100 test ${SALE_CURRENCY.symbol}`}
      </button>
      {msg && <ErrorNote text={msg} className="w-full text-sm text-muted" />}
    </div>
  );
}
