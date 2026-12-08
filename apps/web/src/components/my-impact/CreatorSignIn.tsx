"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { stringToHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { NONCE_TTL_MS } from "../../lib/validator-constants";
import { CREATOR_SIGN_IN_STATEMENT } from "../../lib/creator-constants";
import { useConnectWallet } from "../useConnectWallet";
import { Icon, type IconName } from "../ui/Icon";
import { ErrorNote } from "../ErrorNote";

// Every reader of the session (a page and the header) hears when it starts or ends.
const SESSION_EVENT = "rb-creator-session";
const announce = (wallet: string | null) => window.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: wallet }));

/** The wallet this browser proved with creator sign-in (null = none), and a way to end it. */
export function useCreatorSession() {
  const [wallet, setWallet] = useState<string | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/creator/me", { cache: "no-store" });
      // Only an answer is shared: a failed request must not sign other readers out.
      if (r.ok) announce(((await r.json()) as { wallet: string | null }).wallet ?? null);
      else setWallet(null);
    } catch {
      setWallet(null);
    }
  }, []);
  useEffect(() => {
    const hear = (e: Event) => setWallet((e as CustomEvent<string | null>).detail);
    window.addEventListener(SESSION_EVENT, hear);
    return () => window.removeEventListener(SESSION_EVENT, hear);
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const signOut = useCallback(async () => {
    await fetch("/api/creator/sign-out", { method: "POST" }).catch(() => null);
    announce(null);
  }, []);
  return { wallet, refresh, signOut };
}

/** Connect, then sign a short message. Nothing goes on-chain and it costs nothing. */
export function CreatorSignIn({
  title,
  text,
  onSignedIn,
  icon = "wallet",
  partner,
  head,
}: {
  title?: string;
  text: string;
  onSignedIn: () => void;
  icon?: IconName;
  /** The partner pages: "steps" names email as a way in; "button" is one button and nothing else. */
  partner?: "steps" | "button";
  /** With "button": one card holding this, the button and `text`. */
  head?: ReactNode;
}) {
  const { address, isConnected, chainId, connector } = useAccount();
  const { connectAny, isPending } = useConnectWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wantSign, setWantSign] = useState(false);

  const sign = useCallback(async () => {
    if (!address || !connector) return;
    setBusy(true);
    setError("");
    try {
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error(n.status === 429 ? "Too many attempts. Try again later." : "Sign-in could not start. Try again.");
      const { nonce } = (await n.json()) as { nonce: string };
      const now = new Date();
      const message = createSiweMessage({
        address,
        chainId: chainId ?? 1,
        domain: window.location.host,
        nonce,
        uri: window.location.origin,
        version: "1",
        statement: CREATOR_SIGN_IN_STATEMENT,
        issuedAt: now,
        expirationTime: new Date(now.getTime() + NONCE_TTL_MS),
      });
      // Ask the wallet directly (as the validator sign-in does): a sign-in signature is valid on any network.
      const provider = (await connector.getProvider()) as { request(args: { method: string; params: unknown[] }): Promise<unknown> };
      const signature = (await provider.request({ method: "personal_sign", params: [stringToHex(message), address] })) as string;
      const res = await fetch("/api/creator/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
      if (!res.ok) throw new Error(res.status === 429 ? "Too many attempts. Try again later." : "The signature was not accepted. Try again.");
      onSignedIn();
    } catch (e) {
      const m = e instanceof Error ? e.message : "Sign-in failed.";
      setError(/user (rejected|denied)/i.test(m) ? "You closed the request in your wallet. Nothing was signed." : m);
    } finally {
      setBusy(false);
      setWantSign(false);
    }
  }, [address, chainId, connector, onSignedIn]);

  useEffect(() => {
    if (wantSign && isConnected && address && !busy) void sign();
  }, [wantSign, isConnected, address, busy, sign]);

  const short = address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "";
  return (
    <div className={`flex max-w-[640px] flex-col gap-4 ${head ? "card p-4" : ""}`}>
      {head ?? (
        <div className="card mi-lead">
          <span className="medal medal-off">
            <Icon name={icon} />
          </span>
          <div>
            <b>{title}</b>
            <span>{text}</span>
          </div>
        </div>
      )}
      {isConnected && (
        <div className={`grid grid-cols-[48px_1fr_auto] items-center gap-3 ${head ? "" : "card p-3"}`}>
          <span className="grid h-12 w-12 place-items-center rounded-full bg-primary text-on-primary">
            <Icon name="wallet" />
          </span>
          <span>
            <b className="block font-semibold tabular-nums">{short}</b>
            <span className="text-label text-subtle">connected</span>
          </span>
          <Icon name="check" />
        </div>
      )}
      {partner !== "button" && (
      <div className="two-steps">
        <div className={isConnected ? "done" : "on"}>
          <b>{partner ? "1. Sign in" : "1. Connect"}</b>
          <span className="stt">
            <Icon name={isConnected ? "check" : "wallet"} className="ic-sm" />
            {isConnected ? "done" : partner ? "wallet or email" : "your wallet"}
          </span>
        </div>
        <div className={busy ? "on" : ""}>
          <b>2. Sign</b>
          <span className="stt">
            <Icon name={partner ? "sign" : "clock"} className="ic-sm" />
            {busy ? "waiting for your wallet" : "a short message, no fee"}
          </span>
        </div>
      </div>
      )}
      <button
        className="btn btn-primary btn-block"
        disabled={busy || isPending}
        onClick={() => {
          setError("");
          if (isConnected) void sign();
          else if (connectAny()) setWantSign(true);
          else setError("No wallet found. Install a browser wallet or use a phone wallet.");
        }}
      >
        <Icon name="sign" />
        {busy ? "Confirm in your wallet…" : partner === "button" ? "Sign in with a wallet or email" : partner || isConnected ? "Sign in" : "Connect and sign in"}
      </button>
      {partner !== "button" && (
      <p className="text-label text-subtle">
        Check that the message in your wallet names <b>{typeof window === "undefined" ? "this site" : window.location.host}</b>. Signing proves the wallet is yours; nothing goes on-chain.
      </p>
      )}
      {head && (
        <p className="hint !mt-0">
          <Icon name="users" />
          <span>{text}</span>
        </p>
      )}
      {error && <ErrorNote text={error} className="text-danger" />}
    </div>
  );
}
