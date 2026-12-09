"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CreatorSignIn, useCreatorSession } from "../my-impact/CreatorSignIn";
import { Icon } from "../ui/Icon";

export function EmailConfirm() {
  const session = useCreatorSession();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    const t = new URLSearchParams(window.location.hash.slice(1)).get("t");
    setToken(t || null);
  }, []);

  async function confirm() {
    setState("busy");
    setError("");
    try {
      const r = await fetch("/api/partner/email/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
      const out = (await r.json().catch(() => ({}))) as { error?: string };
      if (r.ok) {
        history.replaceState(null, "", window.location.pathname);
        return setState("done");
      }
      setError(out.error ?? "Our server did not answer. Try again.");
      setState("failed");
    } catch {
      setError("Our server did not answer. Try again.");
      setState("failed");
    }
  }

  if (token === undefined || session.wallet === undefined) return <p className="text-subtle">Loading…</p>;
  if (!token) {
    return (
      <div className="narrow note note-bad">
        <Icon name="alert" />
        <div>
          <b>This link is not complete</b>
          Open the link from the message again, or ask for a new one in the partner cabinet.
        </div>
      </div>
    );
  }
  if (!session.wallet) {
    return <CreatorSignIn icon="users" partner="steps" title="Sign in to confirm your email" text="Use the same wallet you gave the address with." onSignedIn={() => void session.refresh()} />;
  }
  return (
    <div className="narrow flex flex-col gap-4">
      <h1>{state === "done" ? "Your email is confirmed" : "Confirm your email"}</h1>
      {state === "done" ? (
        <>
          <p>We will write to this address when something happens to a partner you belong to. You can switch the optional notices off, or remove the address, on the Team tab.</p>
          <Link className="btn btn-primary self-start" href="/partner?tab=team">
            Open the team tab
          </Link>
        </>
      ) : (
        <>
          <p>Press the button to confirm that the address you gave in the partner cabinet is yours. Nothing else changes.</p>
          {error && (
            <p role="alert" className="note note-bad">
              <Icon name="alert" />
              <span>{error}</span>
            </p>
          )}
          <button type="button" className="btn btn-primary self-start" disabled={state === "busy"} onClick={() => void confirm()}>
            <Icon name="check" />
            Confirm this address
          </button>
        </>
      )}
    </div>
  );
}
