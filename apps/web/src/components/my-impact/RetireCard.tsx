"use client";

import Link from "next/link";
import { useState } from "react";
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from "wagmi";
import { feeOverrides, trwiAbi, trwiV4RetireAbi } from "../../lib/chain";
import { networkByChainId } from "../../lib/networks";
import { confirmedAndSynced } from "../../lib/chain-wait";
import { useNetwork } from "../NetworkProvider";
import { Icon } from "../ui/Icon";
import { Emblem } from "../ui/Emblem";
import { ErrorNote } from "../ErrorNote";
import { areaName, fmtAmount, fmtDate, plural, type CollectionItem } from "./data";
import { Sheet } from "../ui/Sheet";
import { ShareLink } from "../profile/ShareLink";
import { fmtPoints } from "@rb/impact-engine";

/** The retire call exactly as the old portfolio made it (one tRWI, a number of editions, today's contracts). */
export function useRetire() {
  const net = useNetwork();
  const chain = net.chain;
  const { chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient({ chainId: chain.id });
  return async (tokenId: string, amount: bigint): Promise<`0x${string}`> => {
    if (chainId !== chain.id) await switchChainAsync({ chainId: chain.id });
    const fees = await feeOverrides(publicClient);
    // Revision 4 writes a contribution statement; the optional "in the name of" text stays empty for now.
    const hash =
      net.primarySaleVersion === 3
        ? await writeContractAsync({ address: net.trwi, abi: trwiV4RetireAbi, functionName: "retire", args: [BigInt(tokenId), amount, ""], chainId: chain.id, ...fees })
        : await writeContractAsync({ address: net.trwi, abi: trwiAbi, functionName: "retire", args: [BigInt(tokenId), amount], chainId: chain.id, ...fees });
    if (publicClient) {
      const receipt = await confirmedAndSynced(publicClient, hash);
      if (receipt.status !== "success") throw new Error("The retirement was turned down by the network. Nothing was retired.");
    }
    return hash;
  };
}

/** Can this piece be retired from the network the site is on now? */
export function retireBlock(item: CollectionItem, net: { chain: { id: number; name: string }; trwi: string }): string | null {
  if (item.withdrawn) return "Withdrawn editions can no longer be retired.";
  if (item.own) return "This is your own impact.";
  if (item.editionsHeld <= 0) return "All your editions of it are retired.";
  if (item.chainId !== net.chain.id) return `This tRWI is on ${networkByChainId(item.chainId)?.chain.name ?? "another network"}. Switch the site to that network to retire it.`;
  if (item.tokenContract.toLowerCase() !== net.trwi.toLowerCase()) return "This tRWI is on an earlier token contract; it cannot be retired from this page.";
  return null;
}

export function RetireCard({ item, onDone }: { item: CollectionItem; onDone: () => void }) {
  const net = useNetwork();
  const [open, setOpen] = useState(false);
  const block = retireBlock(item, net);
  const top = item.units[0];
  const total = item.editionsHeld + item.editionsRetired;
  const what = [plural(total, "edition"), top ? `${fmtAmount(top.amount)} ${top.noun}` : null].filter(Boolean).join(": ");

  return (
    <div className="card mi-open">
      <div className="mi-open-head">
        <Emblem seed={item.submissionId ?? item.tokenId} domain={item.domain} sdgs={item.sdgs} muted={item.withdrawn} className="w-16" />
        <div className="min-w-0">
          {item.submissionId ? (
            <Link href={`/submission/${item.submissionId}`} className="mi-open-title">
              {item.title}
            </Link>
          ) : (
            <b className="mi-open-title">tRWI #{item.tokenId}</b>
          )}
          <span className="block text-muted">
            {what}.{item.lastBought ? ` Bought ${fmtDate(item.lastBought)}.` : ""}
          </span>
        </div>
      </div>
      {block ? (
        <p className="text-label text-subtle">{block}</p>
      ) : (
        <>
          <button className="btn btn-secondary btn-block" onClick={() => setOpen(true)}>
            <Icon name="seal" />
            Retire in my name
          </button>
          <p className="text-center text-label text-subtle">Retired editions stay yours for good and can never be sold again.</p>
          <RetireSheet item={item} open={open} onClose={() => setOpen(false)} onDone={onDone} />
        </>
      )}
      {item.tokenUrl && (
        <a href={item.tokenUrl} target="_blank" rel="noopener noreferrer" className="textlink self-center">
          <Icon name="link" />
          On-chain record
        </a>
      )}
    </div>
  );
}

/** Choose how many editions, confirm, then the result with a link to the public statement. */
function RetireSheet({ item, open, onClose, onDone }: { item: CollectionItem; open: boolean; onClose: () => void; onDone: () => void }) {
  const retire = useRetire();
  const [n, setN] = useState(1);
  const [state, setState] = useState<"pick" | "busy" | "done" | "error">("pick");
  const [msg, setMsg] = useState("");
  const [tx, setTx] = useState("");
  const max = item.editionsHeld;
  const qty = Math.min(Math.max(1, n), Math.max(1, max));
  const explorer = networkByChainId(item.chainId)?.chain.blockExplorers?.default.url;
  const total = item.editionsHeld + item.editionsRetired;
  const share = (u: { amount: number }) => (u.amount * qty) / Math.max(1, total);
  const top = item.units[0];
  const main = (Object.entries(item.points) as [string, number][]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
  const close = () => {
    onClose();
    if (state !== "busy") {
      setState("pick");
      setMsg("");
    }
  };

  async function go() {
    setState("busy");
    setMsg("");
    try {
      const h = await retire(item.tokenId, BigInt(qty));
      setTx(h);
      setState("done");
      onDone();
    } catch (e) {
      const m = e instanceof Error ? e.message : "retire failed";
      setMsg(/user (rejected|denied)/i.test(m) ? "You closed the request in your wallet. Nothing was retired." : m);
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <Sheet open={open} onClose={close} title={`${plural(qty, "edition")} retired in your name`}>
        <div className="mx-auto w-28">
          <Emblem seed={item.submissionId ?? item.tokenId} domain={item.domain} sdgs={item.sdgs} />
        </div>
        {top && <p className="text-center text-meta text-muted">{fmtAmount(share(top))} {top.noun} is yours for good.</p>}
        <div className="tiles">
          <div className="tile">
            <Icon name="seal" />
            <span className="num">{item.editionsRetired + qty}</span>
            <span className="label">editions retired</span>
          </div>
          <div className="tile">
            <Icon name="grid" />
            <span className="num">{item.editionsHeld - qty}</span>
            <span className="label">still held here</span>
          </div>
          {main && (
            <div className="tile">
              <Icon name="trophy" />
              <span className="num">{fmtPoints(main[1])}</span>
              <span className="label">{areaName(main[0])} points kept</span>
            </div>
          )}
        </div>
        <Link href={`/retired/${item.chainId}/${tx}`} className="btn btn-primary btn-block">
          <Icon name="doc" />
          See the statement
        </Link>
        <div className="flex justify-center">
          <ShareLink title="My retirement statement on Regen Bazaar" path={`/retired/${item.chainId}/${tx}`} />
        </div>
        {explorer && (
          <a href={`${explorer}/tx/${tx}`} target="_blank" rel="noopener noreferrer" className="textlink justify-center">
            <Icon name="link" />
            On-chain record
          </a>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet open={open} onClose={close} title="Retire in your name">
      <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-3">
        <Emblem seed={item.submissionId ?? item.tokenId} domain={item.domain} sdgs={item.sdgs} />
        <div>
          <b className="block font-medium leading-tight">{item.title ?? `tRWI #${item.tokenId}`}</b>
          <span className="text-label text-subtle">you own {plural(max, "edition")}</span>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div>
          <b className="block font-medium" id="rt-label">
            Editions to retire
          </b>
          <span className="text-label text-subtle">1 to {max}</span>
        </div>
        <div className="qty" role="group" aria-labelledby="rt-label">
          <button type="button" aria-label="One edition fewer" disabled={qty <= 1 || state === "busy"} onClick={() => setN(qty - 1)}>
            <Icon name="minus" />
          </button>
          <span aria-live="polite">{qty}</span>
          <button type="button" aria-label="One edition more" disabled={qty >= max || state === "busy"} onClick={() => setN(qty + 1)}>
            <Icon name="plus" />
          </button>
        </div>
      </div>
      <div className="card quest">
        <span className="medal">
          <Icon name="seal" />
        </span>
        <div>
          <b>Yours for good</b>
          <span className="label">{[top ? `${fmtAmount(share(top))} ${top.noun} in your name` : null, "a public statement, your points and badges"].filter(Boolean).join(", ")}</span>
        </div>
      </div>
      <div className="card quest border-danger/40">
        <span className="medal medal-off text-danger">
          <Icon name="alert" />
        </span>
        <div>
          <b>You give up selling them</b>
          <span className="label">Retired editions are burned and can never be sold or moved. This cannot be undone.</span>
        </div>
      </div>
      <button className="btn btn-primary btn-block" disabled={state === "busy"} onClick={() => void go()}>
        <Icon name="seal" />
        {state === "busy" ? "Confirm in your wallet…" : `Retire ${plural(qty, "edition")}`}
      </button>
      <button className="textlink self-center" onClick={close} disabled={state === "busy"}>
        Keep them for now
      </button>
      {msg && <ErrorNote text={msg} className={state === "error" ? "text-danger" : "text-muted"} />}
    </Sheet>
  );
}
