"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";

/**
 * "Share my impact" for one piece of the collection. The picture is drawn by the server from the impact and the
 * number of editions only, so it carries no name, no level, no wallet address and no price.
 */
export function ShareImpact({ submissionId, editions, title, label = "Share" }: { submissionId: string; editions: number; title: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const picture = `/api/share/${submissionId}?editions=${editions}`;
  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm self-start" onClick={() => setOpen(true)}>
        <Icon name="share" />
        {label}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Share my impact">
        {/* eslint-disable-next-line @next/next/no-img-element -- drawn by our own server */}
        <img src={picture} alt={`A share of impact that already happened: ${title}, ${editions} ${editions === 1 ? "edition" : "editions"}`} width={1200} height={630} className="h-auto w-full rounded-[var(--rb-r-card)] border border-line" />
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(new URL(`/submission/${submissionId}`, window.location.origin).href);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } catch {}
            }}
          >
            <Icon name={copied ? "check" : "link"} />
            <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
          </button>
          <a href={picture} download="regen-bazaar-impact.png" className="btn btn-secondary">
            <Icon name="download" />
            Save picture
          </a>
        </div>
        <Link href="/leaderboard?side=buyers" className="textlink self-center">
          <Icon name="trophy" />
          Join a board to share a profile with your name and levels
        </Link>
        <p className="hint">
          <Icon name="eyeoff" />
          The picture shows the impact and your share. No name, no level, no wallet address and no prices. The link opens the impact page.
        </p>
      </Sheet>
    </>
  );
}
