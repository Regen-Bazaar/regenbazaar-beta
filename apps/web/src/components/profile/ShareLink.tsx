"use client";

import { useState } from "react";
import { Icon } from "../ui/Icon";

/** "Share": the device's share sheet where there is one, otherwise the link is copied. */
export function ShareLink({ title, path, label = "Share" }: { title: string; path: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={async () => {
        const url = new URL(path, window.location.origin).href;
        try {
          if (typeof navigator.share === "function") {
            await navigator.share({ title, url });
            return;
          }
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {}
      }}
    >
      <Icon name={copied ? "check" : "share"} />
      <span aria-live="polite">{copied ? "Link copied" : label}</span>
    </button>
  );
}
