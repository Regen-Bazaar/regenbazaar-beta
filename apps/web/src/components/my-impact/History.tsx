"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "../ui/Icon";
import { Emblem } from "../ui/Emblem";
import { ErrorNote } from "../ErrorNote";
import { useAccount } from "wagmi";
import { NO_WALLET_HINT } from "../../lib/wallet";
import { useConnectWallet } from "../useConnectWallet";
import { fmtDate, plural } from "./data";

interface Line {
  date: string;
  kind: "bought" | "retired";
  network: string | null;
  tokenId: string;
  submissionId: string | null;
  title: string | null;
  domain: string | null;
  editions: number;
  pricePaid: { formatted: string | null; symbol: string | null; amount: string } | null;
  txUrl: string | null;
}

const price = (p: NonNullable<Line["pricePaid"]>) =>
  p.formatted !== null ? `${Number(p.formatted).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${p.symbol ?? ""}` : `${p.amount} units`;

/** Purchases and retirements of the connected wallet, newest first. No lookup of other addresses. */
export function History() {
  const { address, isConnected } = useAccount();
  const { connectAny, isPending } = useConnectWallet();
  const [hint, setHint] = useState("");
  const wallet = isConnected && address ? address : null;
  const [lines, setLines] = useState<Line[] | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<"all" | "bought" | "retired">("all");

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await fetch(`/api/my-impact/history?wallet=${encodeURIComponent(wallet ?? "")}`, { cache: "no-store" });
      if (!r.ok) throw new Error("Your history could not be read just now.");
      setLines(((await r.json()) as { history: Line[] }).history);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your history could not be read just now.");
    }
  }, [wallet]);
  useEffect(() => {
    setLines(null);
    if (wallet) void load();
  }, [wallet, load]);

  if (!wallet) {
    return (
      <div className="mt-5 flex max-w-[640px] flex-col gap-3">
        <p className="text-muted">Connect the wallet you bought with to see what it bought and retired.</p>
        <button className="btn btn-primary btn-block" disabled={isPending} onClick={() => connectAny() || setHint(NO_WALLET_HINT)}>
          <Icon name="wallet" />
          Connect wallet
        </button>
        {hint && <ErrorNote text={hint} className="text-muted" />}
      </div>
    );
  }
  if (error) return <ErrorNote text={error} className="mt-5 text-danger" />;
  if (!lines) return <span className="skel mt-5 block h-[280px] max-w-[720px]" />;
  const shown = lines.filter((l) => kind === "all" || l.kind === kind);

  return (
    <div className="mt-5 flex max-w-[720px] flex-col gap-5">
      <div className="chips" role="tablist" aria-label="Which lines">
        {(
          [
            ["all", "All", null],
            ["bought", "Bought", "store"],
            ["retired", "Retired", "seal"],
          ] as const
        ).map(([k, label, ic]) => (
          <button key={k} className={`chip ${kind === k ? "chip-on" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {ic && <Icon name={ic} className="ic-sm" />}
            {label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="card p-5 text-muted">
          Nothing {kind === "retired" ? "retired" : kind === "bought" ? "bought" : "bought or retired"} with {wallet.slice(0, 6)}…{wallet.slice(-4)} yet.{" "}
          <Link href="/marketplace" className="textlink">
            See the marketplace
          </Link>
        </p>
      ) : (
        <ul className="mi-list">
          {shown.map((l, i) => {
            const body = (
              <>
                <Emblem seed={l.submissionId ?? l.tokenId} domain={l.domain} sdgs={[]} />
                <span className="min-w-0">
                  <b>
                    {plural(l.editions, "edition")} of {l.title ?? `tRWI #${l.tokenId}`}
                  </b>
                  <span className="block text-label text-subtle">
                    {fmtDate(l.date)}
                    {l.network ? ` · ${l.network}` : ""}
                  </span>
                </span>
                <span className="amt">
                  <b className="block">{l.kind === "bought" && l.pricePaid ? price(l.pricePaid) : ""}</b>
                  <span className={`text-label ${l.kind === "retired" ? "text-accent" : "text-subtle"}`}>{l.kind}</span>
                </span>
              </>
            );
            return (
              <li key={`${l.txUrl}-${i}`}>
                {l.txUrl ? (
                  <a href={l.txUrl} target="_blank" rel="noopener noreferrer" className="mi-row" aria-label={`${l.kind} ${plural(l.editions, "edition")} on ${fmtDate(l.date)}: open the on-chain record`}>
                    {body}
                  </a>
                ) : (
                  <div className="mi-row">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mi-hint">
        <Icon name="lock" className="ic-sm" />
        Shows the connected wallet only. Each line opens its record on the chain, where purchases are public.
      </p>
    </div>
  );
}
