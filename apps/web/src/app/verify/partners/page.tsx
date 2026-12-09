"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { getAddress, isAddress } from "viem";
import { DEFAULT_NETWORK_KEY, getNetwork, networkByChainId } from "../../../lib/networks";
import { MAX_PARTNER_FEE_BPS, bpsToPercent } from "../../../lib/partner-share";
import { DETACH_FIXED_REASON } from "../../../lib/partner-detach";
import { ErrorNote } from "../../../components/ErrorNote";
import { ValidatorBar, useValidatorMe } from "../../../components/ValidatorBar";
import { useWalletSign } from "../../../components/useWalletSign";
import { SplitBar } from "../../../components/impact/parts";
import { ActivateView, InviteForm, LinkView, day, shortChecksum, signAndSend, type FromApplication, type MadeLink } from "../../../components/partners/AdminInvite";
import { AdminApplications, isOpenStatus, useApplications } from "../../../components/partners/AdminApplications";
import { PartnerLogo } from "../../../components/partners/PartnerBits";
import { PartnerMoveSheet } from "../../../components/partners/PartnerMoveSheet";
import type { Move } from "../../../lib/partner-state";
import { Emblem } from "../../../components/ui/Emblem";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { Sheet } from "../../../components/ui/Sheet";
import { EmptyCard, SkeletonRows } from "../../../components/verify/parts";

type PartnerListing = {
  id: string;
  chainId: number;
  tokenId: string;
  active: boolean;
  submissionId: string;
  title: string;
  maxEditions?: number;
  sold?: number | null;
  firstSaleAt?: string | null;
  partnerFixed?: boolean;
};
type TeamMember = { wallet: string; name: string; role: "owner" | "member" };
type Partner = {
  id: string;
  members?: TeamMember[]; // admins only
  creators?: number; // distinct creators with an impact on sale
  name: string;
  slug?: string | null;
  logoPath?: string | null;
  payoutAddress: string;
  feeBps: number;
  active: boolean;
  createdAt: string;
  listings: PartnerListing[];
  withdrawn?: { title: string; at: string; reason: string | null }[];
  status: string;
  invite?: { createdAt: string; expiresAt: string; used: boolean } | null; // admins only
  signedBy?: { name: string; at: string } | null; // admins only
  profileWaiting?: { description: string; website: string | null; countries: string[]; checksText: string | null; was: { description: string | null; website: string | null; countries: string[]; checksText: string | null }; sentBy: string; sentByRole?: string | null; sentAt: string } | null;
  stopAsk?: { by: string; at: string } | null; // admins only: the owner's ask to stop the sales of impacts paying a lost wallet
  walletChanges?: { current: string; keeping: number; pending: { id: string; address: string; kind: string; askedBy: string; askedByRole?: string | null; mine: boolean; askedAt: string; confirmedAt: string | null; startsAt: string }[] } | null;
  endAsk?: { by: string; at: string; reason: string | null } | null; // admins only: the owner's open ask to end it
  stateByName?: string | null;
  stateAt?: string | null;
  stateReason?: string | null;
  stateSource?: string | null;
};

const stampAt = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const shortAddr = (x: string) => {
  const a = isAddress(x, { strict: false }) ? getAddress(x) : x;
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
};
const explorer = getNetwork(DEFAULT_NETWORK_KEY).chain.blockExplorers?.default.url ?? "";
/** Every partner's share now; a card draws its own split only when it differs. */
const STANDARD_BPS = 250;

/** Share typed as a percent ("5", "2.5") -> basis points, or NaN. */
function percentToBps(v: string): number {
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(v.trim())) return NaN;
  return Math.round(Number(v) * 100);
}

/** Whether this impact has sold editions: the purchase record, or the first sale the site saw. Null when unknown. */
function hasSold(l: PartnerListing): boolean | null {
  if (l.firstSaleAt) return true;
  if (typeof l.sold === "number") return l.sold > 0;
  return null;
}

/** The wallets that may open a partner's cabinet. The first one added is an owner. */
function TeamSheet({ members, busy, error, add, remove }: { members: TeamMember[]; busy: boolean; error: string; add: (m: TeamMember) => Promise<boolean>; remove: (wallet: string) => Promise<boolean> }) {
  const first = !members.some((m) => m.role === "owner");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [wallet, setWallet] = useState("");
  const [role, setRole] = useState<TeamMember["role"]>("member");
  const walletOk = isAddress(wallet.trim(), { strict: false });
  const formOk = name.trim().length >= 2 && walletOk;
  return (
    <div className="flex flex-col gap-4">
      {members.length > 0 && (
        <div className="card px-3 py-1">
          {members.map((m) => (
            <div key={m.wallet} className="ev !grid-cols-[44px_minmax(0,1fr)_auto]">
              <span className="avatar" aria-hidden="true">
                {m.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <b>{m.name}</b>
                <span className="label" title={m.wallet}>
                  {m.role === "owner" ? "Owner" : "Member"}, {shortChecksum(m.wallet)}
                </span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void remove(m.wallet)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {first || adding ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!formOk) return;
            if (await add({ wallet: wallet.trim().toLowerCase(), name: name.trim(), role: first ? "owner" : role })) {
              setName("");
              setWallet("");
              setAdding(false);
            }
          }}
        >
          <label>
            <span className="field-label">Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="field" />
          </label>
          <label>
            <span className="field-label">Wallet</span>
            <input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="0x…" className="field font-mono" aria-invalid={wallet !== "" && !walletOk} />
            {wallet && !walletOk && <span className="errtxt">This is not a full wallet address. It has 42 characters and starts with 0x.</span>}
            <span className="mt-1 block text-label text-subtle">The wallet they sign in with.</span>
          </label>
          {!first && (
            <div className="chips" role="group" aria-label="Role">
              {(["member", "owner"] as const).map((r) => (
                <button key={r} type="button" aria-pressed={role === r} className="chip" onClick={() => setRole(r)}>
                  {r === "owner" ? "Owner" : "Member"}
                </button>
              ))}
            </div>
          )}
          <p className="hint !mt-0">
            <Icon name="eye" />
            <span>They can open the cabinet at once.</span>
          </p>
          <button disabled={!formOk || busy} className="btn btn-primary btn-block">
            <Icon name="sign" />
            {busy ? "Saving…" : "Sign and add"}
          </button>
        </form>
      ) : (
        <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          Add a person
        </button>
      )}
      {!first && (
        <p className="hint !mt-0">
          <Icon name="users" />
          <span>Before you change an owner, write to the partner by the contact you know.</span>
        </p>
      )}
      {error && <p className="errtxt">{error}</p>}
    </div>
  );
}

export default function Partners() {
  const [token, setToken] = useState("");
  const me = useValidatorMe();
  const { signAction } = useWalletSign(me.user?.wallet);
  const [denied, setDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [rows, setRows] = useState<Partner[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState<{ kind: "profile" | "wallet"; p: Partner; w?: { id: string; address: string } } | null>(null);
  const [askText, setAskText] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [share, setShare] = useState("");
  const [detach, setDetach] = useState<{ p: Partner; l: PartnerListing } | null>(null);
  const [pick, setPick] = useState<Partner | null>(null);
  const [teamOf, setTeamOf] = useState<string | null>(null);
  const [moreOf, setMoreOf] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [from, setFrom] = useState<FromApplication | null>(null);
  const [view, setView] = useState<"partners" | "applications">("partners");
  const [link, setLink] = useState<MadeLink | null>(null);
  const [activating, setActivating] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; move: Move } | null>(null);
  const [moveError, setMoveError] = useState("");

  // Admin only on the server: create, stop and resume sales, detach. A validator sees the list and no actions.
  const isAdmin = me.ready && (me.mode === "shared" || me.user?.role === "admin");
  const queue = useApplications(token, isAdmin && !denied);
  const apps = isAdmin && view === "applications";

  useEffect(() => {
    try {
      setToken(sessionStorage.getItem("rb_admin_token") ?? "");
    } catch {}
    if (new URLSearchParams(window.location.search).get("tab") === "applications") setView("applications");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch("/api/partners", { headers: { "x-admin-token": token } });
      setDenied(res.status === 401);
      setLoadError(!res.ok && res.status !== 401);
      setRows(res.ok ? await res.json() : []);
    } catch {
      setLoadError(true);
    }
    setLoading(false);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function call(key: string, url: string, init: RequestInit) {
    setBusy(key);
    setError("");
    const res = await fetch(url, {
      ...init,
      headers: { "content-type": "application/json", "x-admin-token": token },
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setBusy("");
    if (!res?.ok) {
      setError(body.error ?? "The change was not saved. Try again.");
      return false;
    }
    await load();
    return true;
  }

  /** One change of state (3.1), signed with the admin's wallet; the reason is part of what is signed. */
  async function runMove(p: Partner, move: Move, reason: string): Promise<boolean> {
    setMoveError("");
    setBusy(p.id);
    try {
      const withReason = move === "close" || move === "suspend" || move === "end";
      const action = withReason ? { action: `partner_${move}` as const, partnerId: p.id, reason } : { action: move === "reopen" ? ("partner_reopen" as const) : ("partner_resume" as const), partnerId: p.id };
      const signed = me.mode === "personal" ? await signAction(action) : undefined;
      const res = await fetch(`/api/partners/${p.id}`, { method: "PATCH", headers: { "content-type": "application/json", "x-admin-token": token }, body: JSON.stringify({ move, reason, signed }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "The change was not saved. Try again.");
      setBusy("");
      await load();
      return true;
    } catch (err) {
      setBusy("");
      setMoveError(err instanceof Error ? err.message : "Not signed. Nothing was changed.");
      return false;
    }
  }

  async function answerProfile(p: Partner, decision: "approve" | "refuse", why = ""): Promise<void> {
    setError("");
    setBusy(p.id);
    try {
      const reason = decision === "refuse" ? why.replace(/\s+/g, " ").trim() : "";
      if (decision === "refuse" && reason.length < 5) throw new Error("Write a reason, at least 5 characters. Nothing was changed.");
      const signed = me.mode === "personal" ? await signAction({ action: decision === "approve" ? "partner_profile_approve" : "partner_profile_refuse", partnerId: p.id, reason }) : undefined;
      const res = await fetch(`/api/partners/${p.id}/profile`, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": token }, body: JSON.stringify({ decision, reason, signed }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "The answer was not saved. Try again.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Not signed. Nothing was changed.");
    } finally {
      setBusy("");
    }
  }

  async function answerWallet(p: Partner, w: { id: string; address: string }, decision: "confirm" | "decline", fixed = ""): Promise<void> {
    setError("");
    setBusy(p.id);
    try {
      const reason = fixed.replace(/\s+/g, " ").trim();
      if (decision === "decline" && reason.length < 5) throw new Error("Write a reason, at least 5 characters. Nothing was changed.");
      const action = decision === "confirm" ? ({ action: "partner_wallet_confirm" as const, partnerId: p.id, requestId: w.id, payoutAddress: w.address, network: "all" }) : ({ action: "partner_wallet_decline" as const, partnerId: p.id, requestId: w.id, reason });
      const signed = me.mode === "personal" ? await signAction(action) : undefined;
      const res = await fetch(`/api/partners/${p.id}/wallet`, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": token }, body: JSON.stringify({ requestId: w.id, decision, reason, signed }) });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "The answer was not saved. Try again.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Not signed. Nothing was changed.");
    } finally {
      setBusy("");
    }
  }

  /** A change of a partner's team is always signed with the admin's wallet. */
  async function changeTeam(partnerId: string, change: { add: TeamMember } | { remove: string }): Promise<boolean> {
    const key = `team:${partnerId}`;
    let signed: Awaited<ReturnType<typeof signAction>>;
    try {
      setBusy(key);
      setError("");
      signed = await signAction(
        "add" in change ? { action: "partner_member_add", partnerId, ...change.add } : { action: "partner_member_remove", partnerId, wallet: change.remove },
      );
    } catch (err) {
      setBusy("");
      setError(err instanceof Error ? err.message : "Not signed. Nothing was changed.");
      return false;
    }
    return call(key, `/api/partners/${partnerId}/members`, {
      method: "add" in change ? "POST" : "DELETE",
      body: JSON.stringify("add" in change ? { ...change.add, signed } : { wallet: change.remove, signed }),
    });
  }

  /** A fresh one-time link for a record that exists; the earlier one stops working. */
  async function makeLink(p: Partner) {
    setBusy(`link:${p.id}`);
    setError("");
    try {
      const d = await signAndSend<{ link: { token: string; expiresAt: string } }>(signAction, { action: "partner_invite_link", partnerId: p.id }, `/api/partners/${p.id}/invite`, {}, token);
      setActivating(null);
      setLink({ partnerId: p.id, name: p.name, ...d.link, recordWallet: p.status === "invited" || p.status === "accepted" ? null : p.payoutAddress });
      await load();
    } catch (err) {
      setActivating(null);
      setError(err instanceof Error ? err.message : "Not signed. Nothing was changed.");
    }
    setBusy("");
  }

  const team = rows.find((p) => p.id === teamOf) ?? null;
  const hasOwner = (p: Partner) => !!p.members?.some((m) => m.role === "owner");
  const needsOwner = (p: Partner) => isAdmin && me.mode === "personal" && p.status === "active" && !hasOwner(p);
  const live = (p: Partner) => p.status === "active" || p.status === "closed";
  const openMove = (p: Partner, move: Move) => (setError(""), setMoveError(""), setMoreOf(null), setMoving({ id: p.id, move }));

  // One action stands on a card; the rest are under "More".
  const moreItems = (p: Partner) => {
    const items: { icon: IconName; title: string; sub: string; run: () => void }[] = [];
    if (p.status !== "invited" && p.status !== "accepted" && p.members && me.mode === "personal") {
      items.push({ icon: "users", title: hasOwner(p) ? "Team" : "Add the first owner", sub: hasOwner(p) ? "Add a person, remove an owner or a member" : "Add a wallet that opens its cabinet", run: () => (setError(""), setTeamOf(p.id)) });
    }
    if (needsOwner(p) && !p.active) items.push({ icon: "link", title: "Invite an owner", sub: "A one-time link to its cabinet", run: () => void makeLink(p) });
    if (isAdmin && p.listings.length > 0) {
      items.push({ icon: "minus", title: "Detach an impact", sub: "Only before its first sale, on old contracts", run: () => (p.listings.length === 1 ? setDetach({ p, l: p.listings[0] }) : setPick(p)) });
    }
    if (isAdmin && p.status === "active" && p.active) items.push({ icon: "pause", title: "Pause new impacts", sub: "Impacts on sale go on selling", run: () => openMove(p, "close") });
    if (isAdmin && live(p) && p.active) items.push({ icon: "alert", title: "Stop its sales", sub: "For suspected fraud or a stolen wallet", run: () => openMove(p, "suspend") });
    if (isAdmin && live(p) && p.active) items.push({ icon: "x", title: "End the partnership", sub: "Impacts on sale go on selling and paying it", run: () => openMove(p, "end") });
    return items;
  };
  const more = rows.find((p) => p.id === moreOf) ?? null;

  const bps = percentToBps(share);
  const addrOk = isAddress(address.trim());
  const shareOk = Number.isInteger(bps) && bps > 0 && bps <= MAX_PARTNER_FEE_BPS;
  const formOk = name.trim().length >= 2 && addrOk && shareOk;

  return (
    <main className="page-wrap py-8 md:py-12">
      <div className="vf-head">
        <h1>Partners</h1>
      </div>
      <ValidatorBar me={me} current="partners" />
      {denied && me.ready && me.mode === "shared" && (
        <form
          className="mt-8 flex max-w-[560px] gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const t = (new FormData(e.currentTarget).get("token") as string) ?? "";
            try {
              sessionStorage.setItem("rb_admin_token", t);
            } catch {}
            setToken(t);
          }}
        >
          <input name="token" type="password" placeholder="Validator access code" className="field min-w-0 flex-1" />
          <button className="btn btn-secondary btn-sm">Unlock</button>
        </form>
      )}
      {denied && me.mode === "shared" && token && <p className="mt-2 text-sm text-danger">Wrong access code.</p>}

      {!denied && isAdmin && (
        <div className="pc-subtabs" role="group" aria-label="Show">
          {(
            [
              ["partners", "All partners", loading ? 0 : rows.length],
              ["applications", "Applications", queue.list?.filter(isOpenStatus).length ?? 0],
            ] as const
          ).map(([key, label, n]) => (
            <button key={key} type="button" className={`chip ${view === key ? "chip-tab-on" : ""}`} aria-pressed={view === key} onClick={() => setView(key)}>
              {label}
              {n > 0 && <span className="pc-count">{n}</span>}
            </button>
          ))}
        </div>
      )}

      {!denied && !apps && !loading && !loadError && rows.some((p) => p.walletChanges?.pending.length || p.profileWaiting) && (
          <section className="mt-5" aria-label="Needs you">
            <h2 className="text-title mb-3">Needs you</h2>
            <div className="vf-pgrid">
              {rows.flatMap((p) =>
                (p.walletChanges?.pending ?? []).map((w) => {
                  const wc = p.walletChanges!;
                  return (
                    <div key={w.id} className="card vf-pcard">
                      <div className="walletbox min-w-0">
                        <PartnerLogo partner={{ name: p.name, logoPath: p.logoPath ?? null }} />
                        <div className="min-w-0">
                          <b>{p.name} asks to change its payout wallet</b>
                          <span className="label">{w.mine ? `You asked for it, for ${w.askedBy}, ${stampAt(w.askedAt)}` : `Signed by ${w.askedBy}${w.askedByRole ? `, ${w.askedByRole}` : ""}, ${stampAt(w.askedAt)}`}</span>
                        </div>
                      </div>
                      <div className="pair">
                        <div>
                          <span className="label">Now</span>
                          <b className="mono">{shortAddr(wc.current)}</b>
                        </div>
                        <Icon name="chev" />
                        <div>
                          <span className="label">New</span>
                          <b className="mono">{shortAddr(w.address)}</b>
                        </div>
                      </div>
                      <ul className="grid gap-2">
                        {w.kind === "other" && (
                          <li className="pline pline-ok">
                            <Icon name="check" />
                            <span>The new wallet signed that it is theirs</span>
                          </li>
                        )}
                        {w.kind === "safe" && (
                          <li className="pline pline-ok">
                            <Icon name="users" />
                            <span>A Safe the owner belongs to</span>
                          </li>
                        )}
                        {wc.keeping > 0 && (
                          <li className="pline pline-no">
                            <Icon name="alert" />
                            <span>{wc.keeping} {wc.keeping === 1 ? "impact goes" : "impacts go"} on paying the old wallet</span>
                          </li>
                        )}
                        <li className="pline">
                          <Icon name="clock" />
                          <span>{w.confirmedAt ? `Confirmed ${stampAt(w.confirmedAt)}. It starts ${stampAt(w.startsAt)}` : `It starts ${stampAt(w.startsAt)}, if confirmed`}</span>
                        </li>
                      </ul>
                      {!w.confirmedAt && !w.mine && (
                        <p className="hint !mt-0">
                          <Icon name="chat" />
                          <span>Write to the owner by the contact you know before you confirm.</span>
                        </p>
                      )}
                      {w.mine && !w.confirmedAt && (
                        <p className="hint !mt-0">
                          <Icon name="users" />
                          <span>You asked for this change, so another admin confirms it.</span>
                        </p>
                      )}
                      <div className="btn-row justify-end">
                        {!w.confirmedAt && !w.mine && (
                          <button type="button" className="btn btn-secondary" disabled={busy === p.id} onClick={() => (setAskText(""), setAsk({ kind: "wallet", p, w }))}>
                            Decline
                          </button>
                        )}
                        {(w.confirmedAt || w.mine) && (
                          <button type="button" className="btn btn-secondary" disabled={busy === p.id} onClick={() => void answerWallet(p, w, "decline", "Cancelled by an admin.")}>
                            <Icon name="x" />
                            Cancel the change
                          </button>
                        )}
                        <button type="button" className="btn btn-primary" disabled={busy === p.id || !!w.confirmedAt || w.mine} onClick={() => void answerWallet(p, w, "confirm")}>
                          <Icon name="sign" />
                          Sign and confirm
                        </button>
                      </div>
                    </div>
                  );
                }),
              )}
              {rows.flatMap((p) =>
                p.profileWaiting
                  ? [
                      <div key={`profile-${p.id}`} className="card vf-pcard">
                        <div className="walletbox min-w-0">
                          <PartnerLogo partner={{ name: p.name, logoPath: p.logoPath ?? null }} />
                          <div className="min-w-0">
                            <b>{p.name} changed its public page</b>
                            <span className="label">Sent by {p.profileWaiting.sentBy}{p.profileWaiting.sentByRole ? `, ${p.profileWaiting.sentByRole}` : ""}, {stampAt(p.profileWaiting.sentAt)}. Read it before it goes public.</span>
                          </div>
                        </div>
                        {(
                          [
                            ["What it does", p.profileWaiting.was.description, p.profileWaiting.description],
                            ["What it checks", p.profileWaiting.was.checksText, p.profileWaiting.checksText],
                            ["Website", p.profileWaiting.was.website, p.profileWaiting.website],
                            ["Countries", p.profileWaiting.was.countries.join(", "), p.profileWaiting.countries.join(", ")],
                          ] as [string, string | null, string | null][]
                        ).map(([label, was, now]) =>
                          (was ?? "") === (now ?? "") ? null : (
                            <div key={label} className="flex flex-col gap-1">
                              <span className="pc-sub font-semibold">{label}, changed</span>
                              <span className="text-muted">
                                <span className="pc-sub">Was</span>
                                {was || "Nothing yet"}
                              </span>
                              <span>
                                <span className="pc-sub">Now</span>
                                {now || "Nothing"}
                              </span>
                            </div>
                          ),
                        )}
                        <div className="btn-row justify-end">
                          <button type="button" className="btn btn-secondary" disabled={busy === p.id} onClick={() => (setAskText(""), setAsk({ kind: "profile", p }))}>
                            Refuse
                          </button>
                          <button type="button" className="btn btn-primary" disabled={busy === p.id} onClick={() => void answerProfile(p, "approve")}>
                            <Icon name="sign" />
                            Sign and publish
                          </button>
                        </div>
                      </div>,
                    ]
                  : [],
              )}
            </div>
          </section>
        )}
      {!denied && apps && (
        <AdminApplications
          queue={queue}
          adminToken={token}
          invite={(a) => (setError(""), setFrom({ applicationId: a.id, name: a.name, contact: a.contact }), setInviting(true))}
        />
      )}

      {!denied && !apps && (
        <div className="vp-lead">
          <p className="vf-lead">
            {isAdmin
              ? "A partner gets its share inside each purchase. The share is set once."
              : "As a validator you see the queue, your own log lines and this list. An admin adds and detaches partners, stops and resumes their sales and manages the team."}
          </p>
          {!denied && !apps && isAdmin && me.mode === "personal" && (
            <button type="button" className="btn btn-primary" onClick={() => (setError(""), setFrom(null), setInviting(true))}>
              <Icon name="plus" />
              Invite a partner
            </button>
          )}
        </div>
      )}
      {error && <ErrorNote text={error} className="mt-4 text-danger" />}
      {!denied && !apps && !loading && rows.length > 0 && (
        <div className="vp-split">
          <p className="mb-2 text-muted">Each sale of a partner&apos;s impact</p>
          <SplitBar partner={{ name: "Partner", feeBps: STANDARD_BPS }} />
        </div>
      )}

      {denied || apps ? null : loading ? (
        <div className="mt-5">
          <SkeletonRows n={2} />
        </div>
      ) : loadError ? (
        <div className="note mt-6 max-w-[640px]" role="alert">
          <Icon name="alert" />
          <div>
            <b>Partners cannot be read just now</b>
            Nothing was changed.
            <div className="mt-3">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
                <Icon name="refresh" />
                Try again
              </button>
            </div>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <EmptyCard icon="link" title="No partners yet">
          {isAdmin ? `${me.mode === "personal" ? "Invite the first one above." : "Add the first one below."} Its share is paid on every sale of the impacts it is attached to.` : "An admin adds partners."}
        </EmptyCard>
      ) : (
        <>
        <div className="vf-pgrid">
          {rows.map((p) => {
            const pending = p.status === "invited" || p.status === "accepted";
            const hasMore = moreItems(p).length > 0;
            return (
            <div key={p.id} className="card vf-pcard">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="walletbox min-w-0">
                  <PartnerLogo partner={{ name: p.name, logoPath: p.logoPath ?? null }} />
                  <div className="min-w-0">
                    <div className="vf-title !text-xl break-words">{p.name}</div>
                    {p.status === "invited" ? (
                      <span className="text-[0.9375rem] text-subtle">no payout wallet yet</span>
                    ) : explorer ? (
                      <a href={`${explorer}/address/${p.payoutAddress}`} target="_blank" rel="noopener noreferrer" className="link font-mono text-[0.9375rem]" title={p.payoutAddress}>
                        {shortChecksum(p.payoutAddress)}
                      </a>
                    ) : (
                      <span className="font-mono">{shortChecksum(p.payoutAddress)}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-baseline gap-2 sm:block sm:text-right">
                  <div className="vf-share">{bpsToPercent(p.feeBps)}</div>
                  <div className="text-sm text-subtle">of each sale</div>
                </div>
              </div>
              {p.feeBps !== STANDARD_BPS && <SplitBar partner={{ name: "Partner", feeBps: p.feeBps }} />}
              <div className="text-[0.9375rem] text-muted">
                {!pending && p.members && !hasOwner(p) && "No owner yet, so nobody can open its cabinet. "}
                {p.status === "invited" ? (
                  p.invite ? (
                    `Link made ${day(p.invite.createdAt)}, ${new Date(p.invite.expiresAt) > new Date() ? `works until ${day(p.invite.expiresAt)}. Not signed yet` : `ended ${day(p.invite.expiresAt)}`}`
                  ) : (
                    "Not signed yet"
                  )
                ) : p.status === "accepted" ? (
                  p.signedBy ? `${p.signedBy.name} signed the terms on ${day(p.signedBy.at)}` : "Signed, waits for an admin"
                ) : p.listings.length === 0 ? (
                  "No impacts attached"
                ) : (
                  <>
                    {p.listings.length} impact{p.listings.length === 1 ? "" : "s"} attached:{" "}
                    {p.listings.map((l, i) => (
                      <span key={l.id}>
                        {i > 0 ? ", " : ""}
                        <Link href={`/submission/${l.submissionId}`} className="link">
                          {l.title}
                        </Link>
                        <span className="text-subtle">
                          {" "}
                          ({networkByChainId(l.chainId)?.chain.name ?? l.chainId} #{l.tokenId}
                          {l.active ? "" : ", not on sale"})
                        </span>
                      </span>
                    ))}
                  </>
                )}
              </div>
              {!!p.withdrawn?.length && (
                <div className="note note-bad">
                  <Icon name="alert" />
                  <div>
                    <b>{p.withdrawn.length} false {p.withdrawn.length === 1 ? "claim" : "claims"} withdrawn</b>
                    {p.withdrawn.map((w) => (
                      <span key={`${w.title}-${w.at}`} className="block">
                        {w.title}, {day(w.at)}{w.reason ? `: ${w.reason}` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="vf-actions">
                {pending ? (
                  <span className={`mark ${p.status === "invited" ? "mark-q" : "mark-warn"}`}>
                    <Icon name={p.status === "invited" ? "link" : "sign"} />
                    {p.status === "invited" ? "invited" : "signed, waits for you"}
                  </span>
                ) : p.status === "ended" ? (
                  <span className="mark mark-q">
                    <Icon name="calendar" />
                    ended
                  </span>
                ) : !p.active ? (
                  <span className="mark mark-bad">
                    <Icon name="lock" />
                    sales stopped
                  </span>
                ) : p.status === "closed" ? (
                  <span className="mark mark-warn">
                    <Icon name="pause" />
                    new impacts paused
                  </span>
                ) : (
                  <span className="mark">
                    <Icon name="check" />
                    active
                  </span>
                )}
                {isAdmin && me.mode === "personal" && p.status === "accepted" && (
                  <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => (setError(""), setActivating(p.id))}>
                    Check and activate
                  </button>
                )}
                {isAdmin && me.mode === "personal" && p.status === "invited" && (
                  <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => void makeLink(p)}>
                    <Icon name="link" />
                    {busy === `link:${p.id}` ? "Confirm in your wallet…" : "Make a new link"}
                  </button>
                )}
                {!pending && isAdmin && p.status !== "ended" && p.endAsk && live(p) && p.active && (
                  <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => openMove(p, "end")}>
                    End the partnership
                  </button>
                )}
                {!pending && isAdmin && p.status === "closed" && p.active && (
                  <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => openMove(p, "reopen")}>
                    Open new impacts
                  </button>
                )}
                {!pending && isAdmin && !p.active && p.status !== "ended" && (
                  <button className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => openMove(p, "resume")}>
                    Resume sales
                  </button>
                )}
                {!pending && isAdmin && needsOwner(p) && p.active && p.status === "active" && (
                  <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void makeLink(p)}>
                    <Icon name="link" />
                    {busy === `link:${p.id}` ? "Confirm in your wallet…" : "Invite an owner"}
                  </button>
                )}
                {hasMore && (
                  <button className="btn btn-secondary btn-sm" disabled={!!busy} aria-haspopup="dialog" onClick={() => (setError(""), setMoreOf(p.id))}>
                    More
                    <Icon name="down" />
                  </button>
                )}
              </div>
              {p.stopAsk && live(p) && (
                <p className="hint !mt-0">
                  <Icon name="alert" />
                  <span>
                    {p.stopAsk.by} asked on {day(p.stopAsk.at)} to stop the sales of the impacts that pay its lost wallet. Use “Stop its sales” if you agree.
                  </span>
                </p>
              )}
              {p.endAsk && live(p) && (
                <p className="hint !mt-0">
                  <Icon name="calendar" />
                  <span>
                    {p.endAsk.by} asked to end it on {day(p.endAsk.at)}.{p.endAsk.reason ? ` “${p.endAsk.reason}”` : ""}
                  </span>
                </p>
              )}
              {p.stateAt && (p.status === "closed" || !p.active || p.status === "ended") && (
                <p className="hint !mt-0">
                  <Icon name={p.status === "ended" ? "calendar" : !p.active ? "lock" : "pause"} />
                  <span>
                    {p.status === "ended" ? "Ended" : !p.active ? "Stopped" : "Paused"} by {p.stateByName ?? (p.stateSource === "partner" ? "an owner" : "an admin")}, {day(p.stateAt)}.{p.stateReason ? ` “${p.stateReason}”` : ""}
                  </span>
                </p>
              )}
            </div>
            );
          })}
        </div>
        </>
      )}

      {!denied && !apps && isAdmin && me.mode === "shared" && (
        <form
          className="card vf-form max-w-[760px]"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!formOk) return;
            // The payout wallet and share never change after this: the admin's wallet signs them.
            const fields = { name: name.trim(), payoutAddress: address.trim(), feeBps: bps };
            const ok = await call("new", "/api/partners", { method: "POST", body: JSON.stringify(fields) });
            if (ok) {
              setName("");
              setAddress("");
              setShare("");
            }
          }}
        >
          <h2 className="text-title">Add a partner</h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_140px]">
            <label>
              <span className="field-label">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Partner name" className="field" />
            </label>
            <label>
              <span className="field-label">Payout wallet</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" className="field font-mono" aria-invalid={address !== "" && !addrOk} />
              {address && !addrOk && <span className="errtxt">Not a valid address.</span>}
            </label>
            <label>
              <span className="field-label">Share, %, up to 10</span>
              <input value={share} onChange={(e) => setShare(e.target.value)} inputMode="decimal" placeholder="5" className="field" aria-invalid={share !== "" && !shareOk} />
              {share && !shareOk && <span className="errtxt">0.01 to 10.</span>}
            </label>
          </div>
          {shareOk ? (
            <div>
              <p className="mb-2 text-[0.9375rem] text-muted">Each payment with a {bpsToPercent(bps)} share</p>
              <SplitBar partner={{ name: "Partner", feeBps: bps }} />
            </div>
          ) : (
            <p className="text-[0.9375rem] text-muted">Enter a share to see how each payment is split.</p>
          )}
          <button disabled={!formOk || busy === "new"} className="btn btn-primary sm:self-start">
            <Icon name="plus" />
            {busy === "new" ? "Adding…" : "Add partner"}
          </button>
          <p className="hint !mt-0">
            <Icon name="lock" />
            <span>The share is set once and cannot be changed later.</span>
          </p>
        </form>
      )}

      {(() => {
        const target = rows.find((r) => r.id === moving?.id) ?? null;
        return (
          <PartnerMoveSheet
            move={target && moving ? moving.move : null}
            name={target?.name ?? ""}
            selling={target?.listings.filter((l) => l.active).length ?? 0}
            creators={target?.creators ?? 0}
            busy={!!target && busy === target.id}
            error={moveError}
            run={(move, reason) => (target ? runMove(target, move, reason) : Promise.resolve(false))}
            onClose={() => setMoving(null)}
          />
        );
      })()}
      <Sheet open={!!ask} onClose={() => setAsk(null)} title={ask ? (ask.kind === "profile" ? `Refuse the changes of ${ask.p.name}?` : `Decline the wallet change of ${ask.p.name}?`) : ""}>
        {ask && (
          <div className="flex flex-col gap-3.5">
            <label>
              <span className="field-label">{ask.kind === "profile" ? "Why? The owners read it" : "Why? The owner reads it"}</span>
              <textarea className="field" rows={3} maxLength={300} value={askText} onChange={(e) => setAskText(e.target.value)} />
            </label>
            <span className="hint">
              <Icon name="eye" />
              <span>{ask.kind === "profile" ? "The page stays as it is. Your reason is shown to the owners." : "The wallet stays as it is. Your reason is shown to the owner."}</span>
            </span>
            <button
              type="button"
              className="btn btn-danger btn-block"
              disabled={busy === ask.p.id || askText.replace(/\s+/g, " ").trim().length < 5}
              onClick={async () => {
                const a = ask;
                setAsk(null);
                if (a.kind === "profile") await answerProfile(a.p, "refuse", askText);
                else if (a.w) await answerWallet(a.p, a.w, "decline", askText);
              }}
            >
              <Icon name="sign" />
              {ask.kind === "profile" ? "Sign and refuse" : "Sign and decline"}
            </button>
            <button type="button" className="textlink self-center" onClick={() => setAsk(null)}>
              Go back
            </button>
          </div>
        )}
      </Sheet>
      <Sheet open={inviting} onClose={() => setInviting(false)} title={from ? `Invite ${from.name}` : "Invite a partner"}>
        {inviting && <InviteForm sign={signAction} adminToken={token} taken={rows} from={from} made={(l) => (setInviting(false), setLink(l), void load(), void queue.load())} />}
      </Sheet>
      <Sheet open={!!link} onClose={() => setLink(null)} title={`Invitation link for ${link?.name ?? ""}`}>
        {link && <LinkView key={link.token} link={link} />}
      </Sheet>
      <Sheet open={!!activating} onClose={() => setActivating(null)} title="Activate this partner?">
        {activating && (
          <ActivateView
            key={activating}
            partnerId={activating}
            sign={signAction}
            adminToken={token}
            taken={rows}
            done={(activated) => (setActivating(null), activated && void load())}
            newLink={() => {
              const p = rows.find((r) => r.id === activating);
              if (p) void makeLink(p);
            }}
          />
        )}
      </Sheet>

      <Sheet open={!!more} onClose={() => setMoreOf(null)} title={more?.name ?? ""}>
        {more && (
          <div className="card px-3 py-1">
            {moreItems(more).map((it) => (
              <button key={it.title} type="button" className="ev ev-go w-full text-left" onClick={() => (setMoreOf(null), it.run())}>
                <span className="icbox">
                  <Icon name={it.icon} />
                </span>
                <span>
                  <b>{it.title}</b>
                  <span className="label">{it.sub}</span>
                </span>
                <Icon name="chev" />
              </button>
            ))}
          </div>
        )}
      </Sheet>

      <Sheet open={!!team} onClose={() => setTeamOf(null)} title={team ? (hasOwner(team) ? `Team of ${team.name}` : `Add the first owner of ${team.name}`) : ""}>
        {team && (
          <TeamSheet
            key={team.id}
            members={team.members ?? []}
            busy={busy === `team:${team.id}`}
            error={error}
            add={(m) => changeTeam(team.id, { add: m })}
            remove={(wallet) => changeTeam(team.id, { remove: wallet })}
          />
        )}
      </Sheet>

      <Sheet open={!!pick} onClose={() => setPick(null)} title={`Detach ${pick?.name ?? ""} from`}>
        {pick && (
          <div className="flex flex-col gap-2">
            {pick.listings.map((l) => (
              <button key={l.id} className="opt" onClick={() => (setPick(null), setDetach({ p: pick, l }))}>
                {l.title}
              </button>
            ))}
          </div>
        )}
      </Sheet>

      <Sheet open={!!detach} onClose={() => setDetach(null)} title={`Detach ${detach?.p.name ?? ""}?`}>
        {detach && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <Emblem seed={detach.l.submissionId} sdgs={[]} className="w-14" />
              <div className="min-w-0">
                <div className="vf-title">{detach.l.title}</div>
                <div className="vf-sub">
                  {typeof detach.l.sold === "number" ? `${detach.l.sold} of ${detach.l.maxEditions ?? 100} editions bought` : "Editions bought: the purchase record is not available"}
                </div>
              </div>
            </div>
            <div>
              <p className="mb-2 text-[0.9375rem] text-muted">Each payment now</p>
              <SplitBar partner={{ name: "Partner", feeBps: detach.p.feeBps }} />
            </div>
            {detach.l.partnerFixed ? (
              <p className="hint">
                <Icon name="lock" />
                <span>{DETACH_FIXED_REASON}</span>
              </p>
            ) : (
              <>
                <div>
                  <p className="mb-2 text-[0.9375rem] text-muted">Each payment after</p>
                  <SplitBar partner={null} />
                </div>
                <p className="hint">
                  <Icon name="alert" />
                  <span>
                    Sales already made are not changed.{" "}
                    {hasSold(detach.l) === true
                      ? "This impact has sold editions, so a partner cannot be attached to it again."
                      : hasSold(detach.l) === false
                        ? "No edition is sold yet. The cabinet attaches a partner only when an impact is approved, so after detaching this impact stays without a partner."
                        : "The cabinet attaches a partner only when an impact is approved, so after detaching this impact stays without a partner."}
                  </span>
                </p>
              </>
            )}
            <div className="flex flex-wrap justify-end gap-3">
              <button className="btn btn-secondary" onClick={() => setDetach(null)}>
                Cancel
              </button>
              <button
                className="btn btn-danger"
                disabled={detach.l.partnerFixed || busy === detach.l.id}
                onClick={async () => {
                  if (await call(detach.l.id, `/api/listings/${detach.l.id}/partner`, { method: "DELETE" })) setDetach(null);
                }}
              >
                {busy === detach.l.id ? "Detaching…" : "Detach"}
              </button>
            </div>
            {error && <p className="errtxt">{error}</p>}
          </div>
        )}
      </Sheet>
    </main>
  );
}
