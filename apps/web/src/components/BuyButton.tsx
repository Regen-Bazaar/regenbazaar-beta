"use client";

import { explainSaleError } from "../lib/generation5";
import { useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from "wagmi";
import { NO_WALLET_HINT } from "../lib/wallet";
import { NATIVE, erc20Abi, feeOverrides, redeemAbiV1, redeemAbiV2, redeemAbiV3 } from "../lib/chain";
import { buyerCurrencies } from "../lib/networks";
import { confirmedAndSynced } from "../lib/chain-wait";
import { useNetwork } from "./NetworkProvider";
import { useConnectWallet } from "./useConnectWallet";
import { ErrorNote } from "./ErrorNote";
import Link from "next/link";
import { Emblem } from "./ui/Emblem";
import { Icon, type IconName } from "./ui/Icon";
import { Sheet } from "./ui/Sheet";
import { ShareLink } from "./profile/ShareLink";
import type { AreaPoints } from "@rb/impact-engine";
import { PurchaseMoment, usePointsSnapshot } from "./my-impact/PurchaseMoment";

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
/** What the buy sheets show about the purchase. Display only: the purchase itself reads nothing from it. */
export interface BuySummary {
  id: string; // impact id (emblem)
  name: string; // short title
  domain: string | null;
  sdgs: number[];
  price: string; // "0.4532 tUSDG", one edition
  symbol: string;
  creator: string;
  creatorGets: string; // "0.4419 tUSDG"
  facts: { icon: IconName; num: string; noun: string }[]; // the share of the editions being bought
  editions?: number; // how many the texts speak of (default 1); price, creatorGets and facts are for all of them
  points?: { perEdition: AreaPoints; proofLevel: string | null; left: number | null; creatorWallet: string | null }; // for the done sheet
}

type Step = "start" | "allow" | "buy" | "sent";

export function BuyButton({
  listingId,
  label = "Buy this impact",
  className = "mt-4",
  summary,
  editions = 1,
}: {
  listingId: string;
  /** Editions bought in one purchase: a whole number from 1; the server and the contract bound it. */
  editions?: number;
  label?: string;
  className?: string;
  summary?: BuySummary;
}) {
  const net = useNetwork();
  const chain = net.chain;
  const PRIMARY_SALE = net.primarySale;
  const { address, isConnected, chainId } = useAccount();
  // Display only: the wallet's points before this purchase, for the done sheet. The purchase reads nothing from it.
  const before = usePointsSnapshot(summary?.points ? address : undefined);
  const publicClient = usePublicClient({ chainId: chain.id });
  const { connectAny } = useConnectWallet();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  // "unknown": the purchase was sent, but its result could not be read (the network did not answer in time).
  const [state, setState] = useState<"idle" | "busy" | "done" | "error" | "unknown">("idle");
  // Where the purchase is, for the sheet: nothing here changes what is called.
  const [step, setStep] = useState<Step>("start");
  const [allowed, setAllowed] = useState<"" | "done" | "not needed">("");
  const [failedAfterSend, setFailedAfterSend] = useState(false);
  const [open, setOpen] = useState(false);
  // What the sheet shows belongs to the purchase attempt it was opened for, not to a quantity chosen later.
  const [snap, setSnap] = useState<BuySummary | null>(null);
  const [msg, setMsg] = useState("");
  const [tx, setTx] = useState("");
  // Revision 4: the buyer chooses the stablecoin (owner decision 28.11.2026); today's networks have exactly one.
  const coins = net.primarySaleVersion >= 3 ? buyerCurrencies(net) : [];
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
    setStep("start");
    setAllowed("");
    setFailedAfterSend(false);
    setTx("");
    setSnap(summary ?? null);
    setOpen(true);
    try {
      if (chainId !== chain.id) await switchChainAsync({ chainId: chain.id });
      // Whole editions only; anything else buys one.
      const count = Number.isInteger(editions) && editions >= 1 ? editions : 1;
      const query = new URLSearchParams({ amount: String(count) });
      if (coin) query.set("currency", coin);
      if (address) query.set("buyer", address); // generation 5 makes the permission out to this wallet
      const res = await fetch(`/api/listings/${listingId}/voucher?${query}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "voucher unavailable");
      const { voucher, signature, version } = (await res.json()) as {
        voucher: VoucherJson;
        signature: `0x${string}`;
        version: 1 | 2 | 3 | 4;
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
      const amount = BigInt(count);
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
          setStep("allow");
          setMsg("Approve the payment token in your wallet…");
          const approveHash = await writeContractAsync({
            address: v.currency,
            abi: erc20Abi,
            functionName: "approve",
            args: [PRIMARY_SALE, total],
            chainId: chain.id,
            ...(await feeOverrides(publicClient)),
          });
          await confirmedAndSynced(publicClient, approveHash);
          setMsg("");
          setAllowed("done");
        } else setAllowed("not needed");
      } else setAllowed("not needed");
      setStep("buy");
      const common = {
        address: PRIMARY_SALE,
        functionName: "redeem",
        value: v.currency === NATIVE ? total : 0n,
        chainId: chain.id,
        ...(await feeOverrides(publicClient)),
      } as const;
      // The server signs for the contract version deployed on this network; send the matching tuple.
      let hash: `0x${string}`;
      if (version >= 3) {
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
      setStep("sent");
      // The purchase is sent. Read its result before saying "you own": a turned-down transaction buys nothing.
      if (summary && publicClient) {
        let receipt;
        try {
          receipt = await confirmedAndSynced(publicClient, hash);
        } catch {
          setState("unknown");
          setOpen(true);
          return;
        }
        if (receipt.status !== "success") {
          setFailedAfterSend(true);
          throw new Error(`Transaction ${hash} was turned down by ${chain.name}.`);
        }
      }
      setState("done");
      setOpen(true);
    } catch (e) {
      setState("error");
      setMsg(e instanceof Error ? explainSaleError(e.message) : "failed");
      setOpen(true);
    }
  }

  const txUrl = tx ? `${chain.blockExplorers?.default.url}/tx/${tx}` : "";
  const cancelled = /user (rejected|denied)/i.test(msg);

  // Without a summary (older callers) the button keeps its plain inline states.
  if (!summary) {
    if (state === "done") {
      return (
        <a href={txUrl} target="_blank" rel="noopener noreferrer" className={`btn btn-sm w-full border-ok/40 bg-ok-tint text-ok ${className}`}>
          Bought ✓ · view tx
        </a>
      );
    }
    return (
      <div className={className}>
        {coinPicker()}
        <button onClick={buy} disabled={state === "busy"} className="btn btn-primary w-full">
          {state === "busy" ? "Confirm in wallet…" : isConnected ? label : "Connect to buy"}
        </button>
        {msg && <ErrorNote text={msg} className={`mt-2 text-xs ${state === "error" ? "text-danger" : "text-subtle"}`} />}
      </div>
    );
  }

  function coinPicker() {
    if (coins.length <= 1) return null;
    return (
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
    );
  }

  const shown = snap ?? summary;
  const n = shown.editions ?? 1;
  const eds = `${n} ${n === 1 ? "edition" : "editions"}`;
  const what = (
    <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-3">
      <Emblem seed={shown.id} domain={shown.domain} sdgs={shown.sdgs} />
      <div>
        <b className="block font-semibold leading-tight">
          {eds} of {shown.name}
        </b>
        <span className="text-label text-subtle">{shown.price}</span>
      </div>
    </div>
  );
  const sent = step === "sent";
  const title =
    state === "done"
      ? `You own ${eds}`
      : state === "error"
        ? failedAfterSend
          ? "The purchase did not go through"
          : "Nothing was bought"
        : state === "unknown"
          ? "Sent, the result is not read yet"
          : sent
            ? "Waiting for the network"
            : "Confirm in your wallet";

  return (
    <div className={className}>
      {coinPicker()}
      <button onClick={state === "busy" || state === "done" || state === "unknown" ? () => setOpen(true) : buy} className="btn btn-primary w-full">
        {state === "busy"
          ? sent
            ? "Waiting for the network…"
            : "Confirm in wallet…"
          : state === "done"
            ? "Bought · see details"
            : state === "unknown"
              ? "Sent · see details"
              : isConnected
                ? label
                : "Connect to buy"}
      </button>
      {/* Before a wallet is connected there is no sheet: the hint (no wallet found) shows under the button. */}
      {msg && state === "idle" && <ErrorNote text={msg} className="mt-2 text-xs text-subtle" />}

      <Sheet open={open && state !== "idle"} onClose={() => setOpen(false)} title={title}>
        {state === "done" ? (
          <>
            <div className="mx-auto w-28">
              <Emblem seed={shown.id} domain={shown.domain} sdgs={shown.sdgs} />
            </div>
            <p className="text-center text-meta text-muted">
              {shown.creator} received {shown.creatorGets}.
            </p>
            {shown.points && <PurchaseMoment before={before} wallet={address} points={shown.points} editions={n} summaryId={shown.id} />}
            {shown.facts.length > 0 && (
              <div className="tiles">
                {shown.facts.map((f) => (
                  <div key={f.noun} className="tile">
                    <Icon name={f.icon} />
                    <span className="num">{f.num}</span>
                    <span className="label">{f.noun}</span>
                  </div>
                ))}
              </div>
            )}
            <Link href="/portfolio" className="btn btn-primary btn-block">
              <Icon name="grid" />
              See my impact
            </Link>
            <div className="flex justify-center">
              <ShareLink title={shown.name} path={`/submission/${shown.id}`} />
            </div>
            <a href={txUrl} target="_blank" rel="noopener noreferrer" className="textlink justify-center">
              <Icon name="link" />
              On-chain record of this purchase
            </a>
          </>
        ) : state === "unknown" ? (
          <>
            {what}
            <div className="card quest">
              <span className="medal medal-off">
                <Icon name="clock" />
              </span>
              <div>
                <b>The purchase left your wallet</b>
                <span className="label">We could not read its result from the network. Check it on the explorer before you buy again.</span>
              </div>
            </div>
            <a href={txUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-block">
              <Icon name="out" />
              Open it on the explorer
            </a>
          </>
        ) : state === "error" ? (
          <>
            {what}
            <div className="card quest">
              <span className="medal medal-off">
                <Icon name="alert" />
              </span>
              <div>
                <b>{cancelled ? "You cancelled in your wallet" : failedAfterSend ? "The network turned the transaction down" : "The purchase stopped before it was sent"}</b>
                <span className="label">
                  {failedAfterSend ? `No ${shown.symbol} left your wallet. Only the small network fee was spent.` : "No tokens left your wallet."}
                </span>
              </div>
            </div>
            <button type="button" className="btn btn-primary btn-block" onClick={buy}>
              <Icon name="refresh" />
              Try again
            </button>
            {!cancelled && msg && <ErrorNote text={msg} className="text-sm text-muted" />}
          </>
        ) : (
          <>
            {what}
            <div className="two-steps">
              <div className={allowed ? "done" : step === "allow" ? "on" : ""}>
                <b>1. Allow</b>
                <span className="stt">
                  {allowed ? <Icon name="check" /> : step === "allow" ? <Icon name="clock" /> : null}
                  {allowed || (step === "allow" ? "waiting for your wallet" : "checking")}
                </span>
              </div>
              <div className={sent ? "done" : step === "buy" ? "on" : ""}>
                <b>2. Buy</b>
                <span className="stt">
                  {sent ? <Icon name="check" /> : step === "buy" ? <Icon name="clock" /> : null}
                  {sent ? "sent from your wallet" : step === "buy" ? "waiting for your wallet" : "comes next"}
                </span>
              </div>
            </div>
            {sent ? (
              <>
                <p className="hint !text-meta">
                  <Icon name="spin" className="animate-spin" />
                  <span>The network is recording the purchase. Usually under a minute. You can close this; it finishes without you.</span>
                </p>
                <a href={txUrl} target="_blank" rel="noopener noreferrer" className="textlink justify-center">
                  <Icon name="out" />
                  Follow it on the explorer
                </a>
              </>
            ) : (
              <p className="hint">
                <Icon name="wallet" />
                <span>
                  {step === "allow"
                    ? `Allow lets this sale take ${shown.price} and no more. Nothing is paid yet.`
                    : "The impact creator is paid in the same transaction."}
                </span>
              </p>
            )}
          </>
        )}
      </Sheet>
    </div>
  );
}
