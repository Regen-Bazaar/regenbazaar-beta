"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";
import { stringToHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { NONCE_TTL_MS, SIGN_IN_STATEMENT } from "../lib/validator-constants";
import { useConnectWallet } from "./useConnectWallet";
import { ErrorNote } from "./ErrorNote";
import { Icon, type IconName } from "./ui/Icon";

/** Shared mode only: the access code the old /verify form keeps for this tab. */
export function sharedHeaders(): Record<string, string> {
  try {
    const t = sessionStorage.getItem("rb_admin_token");
    return t ? { "x-admin-token": t } : {};
  } catch {
    return {};
  }
}

export type Me = {
  ready: boolean;
  mode: "shared" | "personal";
  user: { id: string; wallet: string; name: string | null; role: "validator" | "admin" } | null;
};

/** Which sign-in the site uses and who is signed in. Until it answers, mode is "shared" (the old code form). */
export function useValidatorMe(): Me {
  const [me, setMe] = useState<Me>({ ready: false, mode: "shared", user: null });
  useEffect(() => {
    // A failed lookup is not "shared mode": keep waiting and retry, so personal sign-in never silently shows the old code form.
    let stop = false;
    const ask = (left: number) =>
      fetch("/api/auth/me")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("me failed"))))
        .then((b) => !stop && setMe({ ready: true, mode: b.mode === "personal" ? "personal" : "shared", user: b.user ?? null }))
        .catch(() => {
          if (!stop && left > 0) setTimeout(() => ask(left - 1), 2000);
        });
    void ask(5);
    return () => {
      stop = true;
    };
  }, []);
  return me;
}

const roleLabel = (r: string) => (r === "admin" ? "admin" : "validator");

/** Personal mode only: sign-in with a wallet signature, or who is signed in with links to team and log. Nothing in shared mode. */
export function ValidatorBar({ me, current }: { me: Me; current?: "queue" | "partners" | "team" | "log" | "feedback" }) {
  const { address, isConnected, chainId, connector } = useAccount();
  const { connectAny, isPending } = useConnectWallet();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [wantSign, setWantSign] = useState(false);

  const signIn = useCallback(async () => {
    if (!address || !connector) return;
    setBusy(true);
    setError("");
    try {
      const n = await fetch("/api/auth/nonce", { method: "POST" });
      if (!n.ok) throw new Error("could not start sign-in");
      const { nonce } = (await n.json()) as { nonce: string };
      const now = new Date();
      const message = createSiweMessage({
        address,
        chainId: chainId ?? 1,
        domain: window.location.host,
        nonce,
        uri: window.location.origin,
        version: "1",
        statement: SIGN_IN_STATEMENT,
        issuedAt: now,
        expirationTime: new Date(now.getTime() + NONCE_TTL_MS),
      });
      // Ask the wallet directly. A sign-in signature is valid on any network, while wagmi's signMessage makes a
      // WalletConnect wallet "switch" to the network it is already on, which fails when that is not one of ours
      // (a phone wallet left on Ethereum mainnet: "Chain not configured").
      const provider = (await connector.getProvider()) as {
        request(args: { method: string; params: unknown[] }): Promise<unknown>;
      };
      const signature = (await provider.request({
        method: "personal_sign",
        params: [stringToHex(message), address],
      })) as string;
      const res = await fetch("/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, signature }),
      });
      if (!res.ok) throw new Error(res.status === 429 ? "too many attempts, try again later" : "This wallet is not on the validator team.");
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "sign-in failed");
    } finally {
      setBusy(false);
      setWantSign(false);
    }
  }, [address, chainId, connector]);

  useEffect(() => {
    if (wantSign && isConnected && address && !busy) void signIn();
  }, [wantSign, isConnected, address, busy, signIn]);

  if (!me.ready || me.mode !== "personal") return null;

  if (me.user) {
    const admin = me.user.role === "admin";
    const tab = (key: string, href: string, label: string, icon: IconName) => (
      <Link href={href} className="chip" aria-current={current === key ? "page" : undefined}>
        <Icon name={icon} />
        {label}
      </Link>
    );
    const name = me.user.name ?? me.user.wallet.slice(0, 8);
    return (
      <div className="mt-4 flex flex-col gap-3">
        <nav className="chips" aria-label="Validator cabinet">
          {tab("queue", "/verify", "Queue", "list")}
          {admin && tab("team", "/verify/team", "Team", "users")}
          {tab("log", "/verify/log", admin ? "Log" : "My log", "clock")}
          {tab("partners", "/verify/partners", "Partners", "link")}
          {admin && tab("feedback", "/verify/feedback", "Feedback", "chat")}
        </nav>
        <div className="flex flex-wrap items-center gap-x-3">
          <span className="vf-who">
            <span className="avatar" aria-hidden="true">
              {name.slice(0, 1).toUpperCase()}
            </span>
            <span>
              {name}, {roleLabel(me.user.role)}
            </span>
          </span>
          <button
            className="textlink"
            onClick={async () => {
              const res = await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => null);
              if (res?.ok) window.location.href = "/verify";
              else setError("Could not sign out. Try again.");
            }}
          >
            <Icon name="out" />
            Sign out
          </button>
          {error && <span className="errtxt">{error}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className="card mt-6 flex max-w-[560px] flex-col gap-3 p-5">
      <span className="icbox" aria-hidden="true">
        <Icon name="wallet" />
      </span>
      <h2 className="text-title">Sign in with your validator wallet</h2>
      <p className="text-muted">
        You sign a short message; nothing goes on-chain and it costs nothing. Check that the message names{" "}
        <b>{typeof window === "undefined" ? "this site" : window.location.host}</b>.
      </p>
      <button
        className="btn btn-primary self-start"
        disabled={busy || isPending}
        onClick={() => {
          setError("");
          if (isConnected) void signIn();
          else if (connectAny()) setWantSign(true);
          else setError("No wallet found. Install a browser wallet or use a phone wallet.");
        }}
      >
        {busy ? "Confirm in your wallet…" : isConnected ? "Sign in" : "Connect wallet and sign in"}
      </button>
      {error && <ErrorNote text={error} className="text-danger" />}
      <p className="hint">
        <Icon name="lock" />
        <span>Only wallets an admin added to the team can sign in.</span>
      </p>
    </div>
  );
}
