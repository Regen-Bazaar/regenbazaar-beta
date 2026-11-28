"use client";

// Small parts shared by the validator cabinet screens (redesign phase 5).
import type { ReactNode } from "react";
import type { Mark } from "../../lib/review-marks";
import { DEFAULT_NETWORK_KEY, getNetwork, networkByChainId } from "../../lib/networks";
import { DOMAIN_LABEL } from "../../lib/impact-view";
import { Icon, type IconName } from "../ui/Icon";

export const netName = (chainId: number | null) => (chainId == null ? getNetwork(DEFAULT_NETWORK_KEY) : networkByChainId(chainId))?.chain.name ?? `chain ${chainId}`;

export function ageText(iso: string, now = Date.now()): string {
  const h = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 3_600_000));
  if (h < 1) return "under an hour ago";
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
export const dateTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const shortWallet = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export const areaName = (d: string | null) => (d ? ((DOMAIN_LABEL as Record<string, string>)[d] ?? d.replace(/_/g, " ")) : "No area");

// Tone of an attention mark: red for what can block a listing, gold for what needs a look.
const BAD = new Set(["link_failed", "duplicate", "no_proof_links", "earlier_rejection", "earlier_withdrawn"]);
const MARK_ICON: Record<string, IconName> = { duplicate: "copy", link_failed: "lock", no_proof_links: "link", no_coordinates: "pin", info_requested: "chat", first_impact: "user" };

export function MarkChip({ m }: { m: Mark }) {
  return (
    <span className={`mark ${BAD.has(m.code) ? "mark-bad" : "mark-warn"}`}>
      <Icon name={MARK_ICON[m.code] ?? "alert"} />
      {m.text}
    </span>
  );
}

export function Marks({ marks, checking }: { marks: Mark[]; checking?: boolean }) {
  return (
    <div className="vf-marks">
      {marks.length === 0 && !checking && (
        <span className="mark">
          <Icon name="check" />
          nothing flagged
        </span>
      )}
      {checking && (
        <span className="mark mark-warn">
          <Icon name="spin" />
          checks running
        </span>
      )}
      {marks.map((m) => (
        <MarkChip key={m.code} m={m} />
      ))}
    </div>
  );
}

export function EmptyCard({ icon, title, children, action }: { icon: IconName; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card vf-empty">
      <span className="vf-empty-ic" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function SkeletonRows({ n = 3 }: { n?: number }) {
  return (
    <div className="card vf-table" aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="vf-row">
          <span className="skel aspect-square w-full rounded-xl" />
          <span className="flex flex-col gap-2">
            <span className="skel h-5 w-3/4 rounded" />
            <span className="skel h-4 w-1/2 rounded" />
          </span>
        </div>
      ))}
    </div>
  );
}
