"use client";

import { useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from "wagmi";
import { NO_WALLET_HINT } from "../lib/wallet";
import { NATIVE, erc20Abi, feeOverrides, redeemAbiV1, redeemAbiV2, redeemAbiV3 } from "../lib/chain";
import { buyerCurrencies } from "../lib/networks";
import { useNetwork } from "./NetworkProvider";
import { useConnectWallet } from "./useConnectWallet";
import { ErrorNote } from "./ErrorNote";

type VoucherJson = {
  tokenId: string;
  creator: `0x${string}`;
  totalIV: string;
  maxEditions: string;
  pricePerEdition: string;
  currency: `0x${string}`;
  beneficiary: `0x${string}`;
  easUID: `0x${string}`;
  metadataURI: string;
  royaltyBps: string;
  feeBps: string;
  partner: `0x${string}`;
  partnerFeeBps: string;
  nonce: string;
  deadline: string;
  // v3 (contract revision 4) only
  recipient?: `0x${string}`;
  resaleFeeBps?: string;
  resalePartnerBps?: string;
  mintCap?: string;
};

/** Connect → fetch a platform-signed voucher → (approve ERC-20 if needed) → redeem (pay + lazily mint 1 edition). */
export function BuyButton({ listingId, label = "Buy this impact", className = "mt-4" }: { listingId: string; label?: string; className?: string }) {
  const net = useNetwork();
  const chain = net.chain;
  const PRIMARY_SALE = net.primarySale;
  const { address, isConnected, chainId } = useAccount();
  const publicClient = usePublicClient({ chainId: chain.id });
  const { connectAny } = useConnectWallet();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  const [tx, setTx] = useState("");
  // Revision 4: the buyer chooses the stablecoin (owner decision 28.11.2026); today's networks have exactly one.
  const coins = net.primarySaleVersion === 3 ? buyerCurrencies(net) : [];
  const [picked, setCoin] = useState<{ net: string; coin: string } | null>(null);
  // A choice made on another network never carries over: fall back to this network's first coin.
  const coin = picked && picked.net === net.key ? picked.coin : (coins[0]?.address ?? "");

  async function buy() {
    if (!isConnected) {
      if (!connectAny()) setMsg(NO_WALLET_HINT);
      return;
    }
    setState("busy");
    setMsg("");
    try {
      if (chainId !== chain.id) await switchChainAsync({ chainId: chain.id });
      const res = await fetch(`/api/listings/${listingId}/voucher${coin ? `?currency=${encodeURIComponent(coin)}` : ""}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "voucher unavailable");
      const { voucher, signature, version } = (await res.json()) as {
        voucher: VoucherJson;
        signature: `0x${string}`;
        version: 1 | 2 | 3;
      };

      const v = {
        tokenId: BigInt(voucher.tokenId),
        creator: voucher.creator,
        totalIV: BigInt(voucher.totalIV),
        maxEditions: BigInt(voucher.maxEditions),
        pricePerEdition: BigInt(voucher.pricePerEdition),
        currency: voucher.currency,
        beneficiary: voucher.beneficiary,
        easUID: voucher.easUID,
        metadataURI: voucher.metadataURI,
        royaltyBps: BigInt(voucher.royaltyBps),
        feeBps: BigInt(voucher.feeBps),
        nonce: BigInt(voucher.nonce),
        deadline: BigInt(voucher.deadline),
      };
      const partner = { partner: voucher.partner, partnerFeeBps: BigInt(voucher.partnerFeeBps) };
      const amount = 1n;
      const total = v.pricePerEdition * amount;
      if (v.currency !== NATIVE) {
        if (!address || !publicClient) throw new Error("wallet not ready");
        const allowance = await publicClient.readContract({
          address: v.currency,
          abi: erc20Abi,
          functionName: "allowance",
          args: [address, PRIMARY_SALE],
        });
        if (allowance < total) {
          setMsg("Approve the payment token in your wallet…");
          const approveHash = await writeContractAsync({
            address: v.currency,
            abi: erc20Abi,
            functionName: "approve",
            args: [PRIMARY_SALE, total],
            chainId: chain.id,
            ...(await feeOverrides(publicClient)),
          });
          await publicClient.waitForTransactionReceipt({ hash: approveHash });
          setMsg("");
        }
      }
      const common = {
        address: PRIMARY_SALE,
        functionName: "redeem",
        value: v.currency === NATIVE ? total : 0n,
        chainId: chain.id,
        ...(await feeOverrides(publicClient)),
      } as const;
      // The server signs for the contract version deployed on this network; send the matching tuple.
      let hash: `0x${string}`;
      if (version === 3) {
        if (!voucher.recipient || voucher.resaleFeeBps === undefined || voucher.resalePartnerBps === undefined || voucher.mintCap === undefined) {
          throw new Error("voucher is missing revision 4 fields");
        }
        const v3 = {
          ...v,
          ...partner,
          recipient: voucher.recipient,
          resaleFeeBps: BigInt(voucher.resaleFeeBps),
          resalePartnerBps: BigInt(voucher.resalePartnerBps),
          mintCap: BigInt(voucher.mintCap),
        };
        // Stablecoins only on revision 4: no value is ever sent.
        hash = await writeContractAsync({ ...common, value: undefined, abi: redeemAbiV3, args: [v3, amount, signature] });
      } else if (version === 2) {
        hash = await writeContractAsync({ ...common, abi: redeemAbiV2, args: [{ ...v, ...partner }, amount, signature] });
      } else {
        hash = await writeContractAsync({ ...common, abi: redeemAbiV1, args: [v, amount, signature] });
      }
      setTx(hash);
      setState("done");
    } catch (e) {
      setState("error");
      setMsg(e instanceof Error ? e.message : "failed");
    }
  }

  if (state === "done") {
    return (
      <a
        href={`${chain.blockExplorers?.default.url}/tx/${tx}`}
        target="_blank"
        rel="noopener noreferrer"
        className={`btn btn-sm w-full border-ok/40 bg-ok-tint text-ok ${className}`}
      >
        Bought ✓ · view tx
      </a>
    );
  }
  return (
    <div className={className}>
      {coins.length > 1 && (
        <label className="mb-2 flex items-center justify-between gap-3 text-sm text-muted">
          Pay with
          <select value={coin} onChange={(e) => setCoin({ net: net.key, coin: e.target.value })} disabled={state === "busy"} className="field w-auto">
            {coins.map((c) => (
              <option key={c.address} value={c.address}>
                {c.symbol}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        onClick={buy}
        disabled={state === "busy"}
        className="btn btn-primary w-full"
      >
        {state === "busy" ? "Confirm in wallet…" : isConnected ? label : "Connect to buy"}
      </button>
      {msg && <ErrorNote text={msg} className={`mt-2 text-xs ${state === "error" ? "text-danger" : "text-subtle"}`} />}
    </div>
  );
}
