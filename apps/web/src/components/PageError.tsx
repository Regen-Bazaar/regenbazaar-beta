"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "./ui/Icon";
import { FeedbackButton } from "./feedback/FeedbackButton";

/** A page that could not be shown: what happened in one line, a way on, and the details for a report. */
export function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const path = usePathname() ?? "";
  const [when, setWhen] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setWhen(new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC"), []);
  // The server hides its own error text and gives a reference; an error in the browser has a message.
  const details = `Error at ${path || "this page"}. ${error.digest ? `Reference ${error.digest}` : (error.message || "No message").split("\n")[0].slice(0, 200)}${when ? `, ${when}` : ""}.`;
  return (
    <main className="page-wrap flex flex-col gap-4 py-5 lg:py-14">
      <div className="card state mx-auto w-full max-w-xl" role="alert">
        <span className="medal medal-off">
          <Icon name="alert" />
        </span>
        <h1 className="text-[1.5rem] [text-wrap:balance]">Something broke on our side</h1>
        <p>The page could not be shown. Your wallet and your editions are not affected.</p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          <Icon name="refresh" />
          Load the page again
        </button>
        <Link href="/marketplace" className="textlink">
          <Icon name="store" />
          Go to the marketplace
        </Link>
        <FeedbackButton label="Tell the team what happened" />
      </div>
      <details className="card mx-auto w-full max-w-xl px-4 py-1" open>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-meta font-semibold [&::-webkit-details-marker]:hidden">
          Details
          <Icon name="down" />
        </summary>
        <p className="break-words pb-1 text-meta text-muted">{details}</p>
        <button
          type="button"
          className="textlink"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(details);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {}
          }}
        >
          <Icon name={copied ? "check" : "copy"} />
          <span aria-live="polite">{copied ? "Copied" : "Copy the error text"}</span>
        </button>
      </details>
    </main>
  );
}
