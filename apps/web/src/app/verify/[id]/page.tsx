"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useWalletSign } from "../../../components/useWalletSign";
import { ValidatorBar, sharedHeaders, useValidatorMe } from "../../../components/ValidatorBar";
import { ReviewPhotos } from "../../../components/verify/ReviewPhotos";
import { EmptyCard, MarkChip, netName, shortWallet } from "../../../components/verify/parts";
import { SdgList } from "../../../components/impact/parts";
import { Emblem } from "../../../components/ui/Emblem";
import { Icon } from "../../../components/ui/Icon";
import { CopyButton } from "../../../components/ui/CopyButton";
import { DEFAULT_NETWORK_KEY, getNetwork, networkByChainId } from "../../../lib/networks";
import { countryName, periodText } from "../../../lib/impact-facts";
import { sdgNumbers } from "../../../lib/sdg";
import { historyText, type CreatorHistorySummary, type Mark, type PriceAtLevel } from "../../../lib/review-marks";
import { describeLine } from "../../../lib/log-format";
import { EMPTY_DRAFT, parseDraft, type DraftContent } from "../../../lib/review-draft";
import { ClaimMarks, CostSection, FactTiles, ScoreSection, SiteSection, type ReviewChoice, type SubmissionV02 } from "../ReviewV02";
import { Evidence, type StoredPage } from "../Evidence";
import { APPROVE_STATEMENT, approvalDecision, approvalResource } from "../../../lib/validator-constants";
import { Decision, levelName, type Counted } from "./Decision";
import { attachedPartner, type ReviewClaim } from "./PartnerClaim";
import { cleanupKey, type CleanupResult } from "../../../components/verify/CleanupCheck";
import { WithdrawAsk, WithdrawStatus } from "../../../components/verify/Withdraw";
import type { WithdrawView } from "../../../lib/withdrawal-view";

type Sub = SubmissionV02 & {
  title: string;
  description: string;
  status: string;
  domain: string | null;
  ivValue: string | null;
  chainId: number | null;
  createdAt: string;
  frameworkTags: { sdg: string[]; ebf: string[] } | null;
  mediaUris: string[] | null;
  methodologyVersion: string | null;
  domainScores: unknown;
  tablesVersion: string | null;
  org: { name: string; wallet: string; verified: boolean } | null;
  possibleDuplicates: { id: string; title: string; status: string; reason: string }[];
  submitSignature?: string | null;
};
type Workspace = {
  submission: Sub;
  partnerClaim: ReviewClaim | null;
  history: { items: { id: string; title: string; status: string; proofLevel: string | null; createdAt: string; withdrawn: boolean; decision: string | null }[]; summary: CreatorHistorySummary };
  marks: Mark[];
  state: { state: string; openedBy: string | null; openedAt: string | null; placeNames: string[]; proofStatus: string };
  proofPages: StoredPage[];
  notes: { id: string; at: string; by: string; body: string }[];
  timeline: ({ at: string; by: string | null } & (
    | { kind: "submitted"; title: string; detail: string }
    | { kind: "note"; title: string; detail: string }
    | { kind: "log"; line: { action: string; before: unknown; after: unknown; note: string | null; result: string; error: string | null } }
  ))[];
  consequence: PriceAtLevel[];
  aiRuns: { id: string; createdAt: string; job: string; provider: string; model: string; instructionVersion: string; inputTokens: number | null; outputTokens: number | null; durationMs: number; ok: boolean; error: string | null }[];
  decisions: { id: string; decision: string; note: string | null; at: string; by: string | null }[];
  withdrawal: WithdrawView | null;
  role: string;
};
type Result =
  | { kind: "approve"; tokenId?: string; attestTx?: string; existing?: boolean }
  | { kind: "request_info" }
  | { kind: "reject" }
  | { kind: "failed"; error: string; at: string }
  | { kind: "taken"; by: string | null; decision: string; at: string };

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const MIN_REASON = 5;
const RECENT_OPEN_MS = 30 * 60_000;
const SECTIONS = [
  ["claim", "Claim"],
  ["evidence", "Evidence"],
  ["photos", "Photos"],
  ["site", "Site"],
  ["score", "Score"],
  ["decision", "Decision"],
] as const;

export default function ImpactPage() {
  const { id } = useParams<{ id: string }>();
  const me = useValidatorMe();
  const { sign } = useWalletSign(me.user?.wallet);
  const [w, setW] = useState<Workspace | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [draft, setDraft] = useState<DraftContent>(EMPTY_DRAFT);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const [others, setOthers] = useState<{ by: string; savedAt: string }[]>([]);
  const [busy, setBusy] = useState<"" | "approve" | "reject" | "request_info" | "note">("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [openedBefore, setOpenedBefore] = useState<{ by: string; at: string } | null>(null);
  const [photoCount, setPhotoCount] = useState<number | null>(null);
  const [cleanupResult, setCleanupResult] = useState<CleanupResult | null>(null);
  const [checking, setChecking] = useState(false);
  const opened = useRef(false);
  const draftReady = useRef(false);
  const deciding = useRef(false);
  const draftRef = useRef<DraftContent>(EMPTY_DRAFT);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (): Promise<Workspace | null> => {
    const res = await fetch(`/api/review/${id}`, { headers: sharedHeaders() }).catch(() => null);
    setStatus(res ? res.status : 0);
    if (!res?.ok) return null;
    const data = (await res.json()) as Workspace;
    setW(data);
    return data;
  }, [id]);

  // First read (who had it open before me), then tell the server I opened it (starts the automatic proof check once),
  // then read again; then the draft.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    (async () => {
      const before = await load();
      if (!before) return;
      if (before.state.openedBy && before.state.openedAt && Date.now() - new Date(before.state.openedAt).getTime() < RECENT_OPEN_MS) {
        setOpenedBefore({ by: before.state.openedBy, at: before.state.openedAt });
      }
      await fetch(`/api/review/${id}/open`, { method: "POST", headers: { "content-type": "application/json", ...sharedHeaders() }, body: "{}" }).catch(() => {});
      await load();
      const d = await fetch(`/api/review/${id}/draft`, { headers: sharedHeaders() }).catch(() => null);
      if (d?.ok) {
        const b = (await d.json()) as { draft: unknown; savedAt: string | null; others: { by: string; savedAt: string }[] };
        const p = b.draft ? parseDraft(b.draft) : null;
        if (p?.ok) {
          draftRef.current = p.draft;
          setDraft(p.draft);
        }
        setSavedAt(b.savedAt);
        setOthers(b.others ?? []);
        draftReady.current = true;
      } else if (d?.status === 409) {
        setSaveError("Drafts need a personal sign-in: nothing is kept if you leave");
      } else {
        // Saving now could overwrite a draft that could not be read; the page works without it.
        setSaveError("The draft could not be read; changes are not saved until you reload");
      }
      setDraftLoaded(true);
    })();
  }, [id, load]);

  // Who had it open is about other people only.
  useEffect(() => {
    if (openedBefore && me.user?.name && openedBefore.by === me.user.name) setOpenedBefore(null);
  }, [openedBefore, me.user?.name]);

  // While the automatic check runs, look again every few seconds (at most two minutes).
  const running = w?.state.proofStatus === "running";
  useEffect(() => {
    if (!running) return;
    let n = 0;
    const t = setInterval(() => {
      if (++n > 40) clearInterval(t);
      else void load();
    }, 3000);
    return () => clearInterval(t);
  }, [running, load]);

  // The draft is saved on our server a moment after each change ("Draft saved 14:02").
  const saveDraft = useCallback(
    async (d: DraftContent) => {
      if (deciding.current || !draftReady.current) return;
      const res = await fetch(`/api/review/${id}/draft`, { method: "PUT", headers: { "content-type": "application/json", ...sharedHeaders() }, body: JSON.stringify(d) }).catch(() => null);
      if (!res) return setSaveError("Draft not saved: no connection");
      const b = (await res.json().catch(() => ({}))) as { savedAt?: string | null; error?: string };
      if (res.ok) {
        setSaveError("");
        setSavedAt(b.savedAt ?? null);
      } else setSaveError(`Draft not saved: ${b.error ?? "error"}`);
    },
    [id],
  );
  const onDraft = (d: DraftContent) => {
    draftRef.current = d;
    setDraft(d);
    setError("");
    if (!draftReady.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveDraft(d), 1200);
  };
  const choice: ReviewChoice = { proofLevel: draft.level, esm: draft.esm };
  const onChoice = (c: ReviewChoice) => onDraft({ ...draft, level: c.proofLevel as DraftContent["level"], esm: c.esm as DraftContent["esm"] });

  async function signApproval(sub: Sub | undefined, partnerId: string) {
    if (!sub) throw new Error("The impact is not loaded yet.");
    const listedOn = sub.chainId == null ? getNetwork(DEFAULT_NETWORK_KEY) : networkByChainId(sub.chainId);
    if (!listedOn) throw new Error("This impact's network is not available.");
    const d = draftRef.current;
    const decisionText = approvalDecision({
      submissionId: id,
      proofLevel: d.level || sub.proofLevel || null,
      esm: d.esm ? Number(d.esm) : null,
      partnerId: partnerId || null,
      creatorSignature: sub.submitSignature ?? null,
    });
    const { message, signature } = await sign({ statement: APPROVE_STATEMENT, resources: [approvalResource(decisionText)], chainId: listedOn.chain.id });
    return { decision: decisionText, message, signature };
  }

  // A cleanup is typed only when the creator named the partner that has its own record, and it can be attached.
  const takesRecord = (c: ReviewClaim | null | undefined) => !!c && c.kind === "machine" && c.state === "active" && !c.self;
  const typedCleanup = (d: DraftContent) => (takesRecord(w?.partnerClaim) && d.cleanup?.id ? d.cleanup : undefined);

  async function checkCleanup() {
    const c = typedCleanup(draftRef.current);
    if (!c) return;
    setChecking(true);
    setError("");
    const res = await fetch(`/api/review/${id}/cleanup?source=${encodeURIComponent(c.source)}&id=${encodeURIComponent(c.id)}`, { headers: sharedHeaders() }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    const key = cleanupKey(c.source, c.id);
    setCleanupResult(res?.ok ? { key, view: body } : { key, error: body.error ?? "The cleanup could not be read. Try again." });
    setChecking(false);
  }

  async function decide(decision: "approve" | "reject" | "request_info") {
    if ((decision === "reject" || decision === "request_info") && draftRef.current.reason.trim().length < MIN_REASON) {
      setError("Write the public reason first: the impact creator and buyers will read it.");
      return;
    }
    if (decision === "approve" && v02 && !draftRef.current.level && !s?.proofLevel) {
      setError("Choose a level first. Level 1 is the lowest that can be listed.");
      return;
    }
    // The flags of a cleanup are seen before it is approved: an unchecked number is checked first.
    const typed = decision === "approve" ? typedCleanup(draftRef.current) : undefined;
    if (typed && !(cleanupResult?.key === cleanupKey(typed.source, typed.id) && cleanupResult.view)) {
      await checkCleanup();
      setError("Look at the DeCleanup cleanup above, then press Verify and list again.");
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setBusy(decision);
    setError("");
    // The draft is saved first, so a decision that fails to list keeps exactly what was chosen; then no more saves
    // until the decision is answered.
    await saveDraft(draftRef.current);
    deciding.current = true;
    // Someone may have decided while this page was open: read again before sending.
    const fresh = await load();
    if (fresh && fresh.submission.status !== "pending_verification") {
      const last = fresh.decisions.at(-1);
      setResult({ kind: "taken", by: last?.by ?? null, decision: last?.decision ?? fresh.submission.status, at: last?.at ?? new Date().toISOString() });
      setBusy("");
      deciding.current = false;
      return;
    }
    // The partner is not chosen here: it follows from the claim, the partner's answer and, for a record, the number.
    const partnerId = decision === "approve" ? attachedPartner(fresh?.partnerClaim ?? w?.partnerClaim, !!typed) : "";
    if (decision === "approve" && partnerId !== attachedPartner(w?.partnerClaim, !!typed)) {
      setError("The partner's side changed while this page was open. Read the Partner block, then press Verify and list again.");
      setBusy("");
      deciding.current = false;
      return;
    }
    // A signed-in validator signs the approval with their wallet: the exact decision (level, ESM, partner, and the
    // creator's own signature) goes into the token's metadata. No fee, nothing on-chain.
    let approval: { decision: string; message: string; signature: string } | undefined;
    if (decision === "approve" && me.mode === "personal") {
      try {
        approval = await signApproval(fresh?.submission ?? s, partnerId);
      } catch (e) {
        setError(e instanceof Error ? e.message : "The approval was not signed. Nothing was sent; your draft is kept.");
        setBusy("");
        deciding.current = false;
        return;
      }
    }
    const res = await fetch("/api/verifications", {
      method: "POST",
      headers: { "content-type": "application/json", ...sharedHeaders() },
      body: JSON.stringify({
        submissionId: id,
        decision,
        note: draftRef.current.reason.trim() || undefined,
        proofLevel: draftRef.current.level || undefined,
        esm: draftRef.current.esm ? Number(draftRef.current.esm) : undefined,
        partnerId: partnerId || undefined,
        internalNote: draftRef.current.note.trim() || undefined,
        approval,
        cleanup: typed,
      }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    if (!res) setError("No connection. Nothing was sent; your draft is kept.");
    else if (res.status === 502) setResult({ kind: "failed", error: body.error ?? "listing failed", at: new Date().toISOString() });
    else if (!res.ok) setError(body.error ?? "The decision was not saved.");
    else {
      if (decision === "approve") {
        const l = body.listings?.[0] ?? {};
        setResult({ kind: "approve", tokenId: l.tokenId, attestTx: l.attestTx, existing: l.existing });
      } else setResult({ kind: decision });
      if (saveTimer.current) clearTimeout(saveTimer.current);
      await fetch(`/api/review/${id}/draft`, { method: "DELETE", headers: sharedHeaders() }).catch(() => {});
      draftRef.current = EMPTY_DRAFT;
      setDraft(EMPTY_DRAFT);
      setSavedAt(null);
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    deciding.current = false;
    setBusy("");
    await load();
  }

  async function addNote() {
    const text = draftRef.current.note.trim();
    if (!text) return;
    setBusy("note");
    setError("");
    const res = await fetch(`/api/review/${id}/notes`, { method: "POST", headers: { "content-type": "application/json", ...sharedHeaders() }, body: JSON.stringify({ body: text }) }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) setError(body.error ?? "The note was not saved.");
    else if (draftRef.current.note.trim() === text) onDraft({ ...draftRef.current, note: "" });
    setBusy("");
    await load();
  }

  const s = w?.submission;
  const net = s ? (s.chainId == null ? getNetwork(DEFAULT_NETWORK_KEY) : networkByChainId(s.chainId)) : undefined;
  const explorer = net?.chain.blockExplorers?.default.url ?? "";
  const waiting = s?.status === "pending_verification";
  const v02 = s?.methodologyVersion === "v0.2";
  const environment = !!s?.ivResult?.domainScores.some((d) => d.domain === "environment");
  const counted: Counted = {
    pagesSaved: w ? w.proofPages.filter((p) => !p.error).length : 0,
    earlierVerified: w?.history.summary.approved ?? 0,
    warnings: (s?.proofChecks ?? []).reduce((n, c) => n + (c.error ? 1 : 0) + c.flags.filter((f) => f.severity !== "ok").length, 0),
  };
  const lastDecision = w?.decisions.at(-1);
  const withdrawn = !!w?.withdrawal?.listing.withdrawnAt;
  const chosen = levelName(draft.level);

  return (
    <main className="page-wrap py-6 md:py-10">
      <Link href="/verify" className="backlink">
        <Icon name="back" />
        Queue
      </Link>
      <ValidatorBar me={me} current="queue" />
      {status === 404 && (
        <EmptyCard icon="search" title="This impact does not exist" action={<Link href="/verify" className="btn btn-secondary">Back to the queue</Link>}>
          The link may be wrong or cut short.
        </EmptyCard>
      )}
      {status !== null && ![200, 401, 404].includes(status) && (
        <EmptyCard icon="alert" title="The impact could not be loaded" action={<button className="btn btn-secondary" onClick={() => void load()}><Icon name="refresh" />Try again</button>}>
          {status === 0 ? "Check the connection." : "The server answered with an error. Try again in a minute."}
        </EmptyCard>
      )}
      {!w && status === null && <div className="skel mt-6 h-64 w-full rounded-2xl" aria-label="Loading" />}

      {w && s && (
        <>
          {openedBefore && waiting && (
            <div className="note mt-4">
              <Icon name="users" />
              <div>
                <b>{openedBefore.by} opened this impact {Math.max(1, Math.round((Date.now() - new Date(openedBefore.at).getTime()) / 60_000))} min ago</b>
                You can both read it. Talk before deciding, so the impact creator gets one answer.
              </div>
            </div>
          )}

          {w.withdrawal && <WithdrawStatus view={w.withdrawal} me={me} onChanged={() => void load()} />}

          <nav className="vf-jump" aria-label="Parts of the review">
            {SECTIONS.filter(([k]) => (k !== "score" || v02) && (k !== "decision" || waiting || !result)).map(([k, label]) => (
              <a key={k} href={`#${k}`} className="chip">
                {label}
              </a>
            ))}
          </nav>

          <div className="vf-cols">
            <div className="vf-main">
              {/* The claim */}
              <section id="claim" className="vf-sec" aria-labelledby="claim-h">
                <h2 id="claim-h">The claim</h2>
                <div className="card flex flex-col gap-4 p-4 lg:p-5">
                  <div className="flex gap-3">
                    <Emblem seed={s.id} domain={s.domain} sdgs={sdgNumbers(s.frameworkTags?.sdg)} className="w-16 self-start lg:w-20" />
                    <div className="min-w-0">
                      <h1 className="vf-title !text-[1.25rem] lg:!text-[1.375rem]">{s.title}</h1>
                      <div className="vf-sub vf-meta">
                        {countryName(s.context) && (
                          <span>
                            <Icon name="pin" /> {countryName(s.context)}
                          </span>
                        )}
                        {periodText(s.context) && (
                          <span>
                            <Icon name="calendar" /> {periodText(s.context)}
                          </span>
                        )}
                        <span>
                          <Icon name="globe" /> {net?.chain.name ?? netName(s.chainId)}
                        </span>
                        <span>sent {when(s.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                  {v02 && <FactTiles s={s} />}
                  <p className="vf-quote">{s.description}</p>
                  <p className="hint !mt-0">Written by the impact creator, not checked.</p>
                  <SdgList goals={sdgNumbers(s.frameworkTags?.sdg)} />
                  {v02 ? <ClaimMarks s={s} /> : <p className="vf-sub">Scored with methodology v0.1: no proof level or price model applies. Approve or reject only.</p>}
                  <a href={`/submission/${s.id}`} target="_blank" rel="noopener noreferrer" className="textlink self-start">
                    <Icon name="out" />
                    Public page
                  </a>
                </div>

                <div className="card flex flex-wrap items-center gap-3 p-4">
                  <span className="avatar !border-0 !bg-[var(--rb-primary)] font-semibold text-[var(--rb-on-primary)]" aria-hidden="true">
                    {(s.org?.name ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="vf-title">
                      {s.org?.name ?? "unknown impact creator"}
                      {s.org && !s.org.verified ? <span className="vf-sub inline"> (not verified)</span> : null}
                    </div>
                    <div className="vf-sub">
                      {historyText(w.history.summary)}. Payout wallet {s.org?.wallet ? shortWallet(s.org.wallet) : "none"}
                    </div>
                  </div>
                  {s.org?.wallet && explorer && (
                    <a href={`${explorer}/address/${s.org.wallet}`} target="_blank" rel="noopener noreferrer" className="textlink">
                      <Icon name="link" />
                      Wallet
                    </a>
                  )}
                  {w.history.items.length > 0 && (
                    <ul className="w-full space-y-1 border-t border-line pt-2 text-[0.9375rem]">
                      {w.history.items.map((h) => (
                        <li key={h.id}>
                          <Link href={`/verify/${h.id}`} className="link">
                            {h.title}
                          </Link>{" "}
                          <span className="text-subtle">
                            {h.status.replace(/_/g, " ")}
                            {h.proofLevel ? `, ${h.proofLevel}` : ""}
                            {h.withdrawn ? ", withdrawn" : ""}, {when(h.createdAt).slice(0, 11)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {w.history.items.length === 0 && <p className="hint w-full !mt-0">A new wallet carries no history; that says nothing about the person.</p>}
                </div>

                {w.marks.filter((m) => m.code !== "duplicate").length > 0 && (
                  <div>
                    <div className="mb-1 text-sm text-subtle">Things to look at (fixed rules, not a verdict)</div>
                    <div className="vf-marks !mt-0">
                      {w.marks
                        .filter((m) => m.code !== "duplicate")
                        .map((m) => (
                          <MarkChip key={m.code} m={m} />
                        ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Similar impact */}
              {s.possibleDuplicates.length > 0 ? (
                <div className="note note-bad">
                  <Icon name="copy" />
                  <div>
                    <b>A similar impact {s.possibleDuplicates.some((d) => d.status === "verified" || d.status === "tokenized") ? "is already verified" : "exists"}</b>
                    <ul className="mt-1 space-y-1">
                      {s.possibleDuplicates.map((d) => (
                        <li key={d.id}>
                          <Link href={`/verify/${d.id}`} className="link">
                            {d.title}
                          </Link>{" "}
                          ({d.status.replace(/_/g, " ")}): {d.reason}
                        </li>
                      ))}
                    </ul>
                    Compare them before any level.
                  </div>
                </div>
              ) : (
                <div className="card flex items-center gap-3 p-4">
                  <span className="icbox" aria-hidden="true">
                    <Icon name="copy" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="vf-title">No similar impact found</div>
                    <div className="vf-sub">Same text anywhere, or the same actions or period from this impact creator</div>
                  </div>
                  <Icon name="check" />
                </div>
              )}

              <Evidence
                id={s.id}
                proofLinks={Array.isArray(s.proofLinks) ? s.proofLinks : []}
                photoLinks={s.mediaUris ?? []}
                checks={s.proofChecks}
                pages={w.proofPages}
                placeNames={w.state.placeNames}
                proofStatus={w.state.proofStatus}
                onChanged={load}
              />

              <section id="photos" className="vf-sec" aria-labelledby="photos-h">
                <h2 id="photos-h">Photos from the impact creator{photoCount ? `, ${photoCount}` : ""}</h2>
                <ReviewPhotos submissionId={s.id} period={{ start: s.context?.periodStart, end: s.context?.periodEnd }} pin={s.location} onCount={setPhotoCount} />
              </section>

              {v02 && <SiteSection s={s} choice={choice} onChoice={onChoice} environment={environment} />}
              {v02 && <ScoreSection s={s} />}
              {v02 && <CostSection cost={s.context?.cost} country={s.context?.country} />}

              {w.aiRuns.length > 0 && (
                <details className="vf-sec">
                  <summary className="textlink cursor-pointer">AI calls on this impact ({w.aiRuns.length})</summary>
                  <ul className="mt-2 space-y-0.5 text-[0.9375rem] text-muted">
                    {w.aiRuns.map((r) => (
                      <li key={r.id}>
                        {r.job.replace(/_/g, " ")}, {r.provider}/{r.model}, {r.ok ? "answered" : `failed: ${r.error ?? "error"}`}, {r.durationMs} ms
                        {r.inputTokens !== null ? `, ${r.inputTokens}/${r.outputTokens ?? 0} tokens` : ""}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>

            <aside className="vf-side">
              {result?.kind === "taken" ? (
                <EmptyCard icon="users" title={`${result.by ?? "Another validator"} decided this impact`} action={<Link href="/verify" className="btn btn-primary"><Icon name="list" />Back to the queue</Link>}>
                  {s.title} was {result.decision === "approve" ? "verified" : result.decision === "reject" ? "rejected" : result.decision.replace(/_/g, " ")} at{" "}
                  {new Date(result.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. Your decision was not sent; your draft is removed with that decision.
                </EmptyCard>
              ) : result?.kind === "approve" ? (
                <div className="note note-ok">
                  <Icon name="check" />
                  <div>
                    <b>Verified and listed{result.existing ? " (it was already listed)" : ""}</b>
                    Recorded on {net?.chain.name ?? "its network"}
                    {result.tokenId ? ` as tRWI #${result.tokenId}` : ""}, 100 editions.
                    <div className="mt-2 flex flex-wrap gap-x-4">
                      <Link href={`/submission/${s.id}`} className="textlink">
                        Open the impact page
                      </Link>
                      {result.attestTx && explorer && (
                        <a href={`${explorer}/tx/${result.attestTx}`} target="_blank" rel="noopener noreferrer" className="textlink">
                          <Icon name="out" />
                          The record on the network
                        </a>
                      )}
                      <Link href="/verify" className="textlink">
                        Back to the queue
                      </Link>
                    </div>
                  </div>
                </div>
              ) : result?.kind === "request_info" || result?.kind === "reject" ? (
                <div className={`note ${result.kind === "reject" ? "note-bad" : ""}`}>
                  <Icon name={result.kind === "reject" ? "x" : "alert"} />
                  <div>
                    <b>{result.kind === "reject" ? "Rejected" : "More proof asked"}</b>
                    {result.kind === "reject"
                      ? "The impact is not listed. Your reason shows on its public page."
                      : "The impact stays in Waiting with a mark. Your reason shows on its public page; the impact creator is not told by itself."}
                    <div className="mt-2">
                      <Link href="/verify" className="textlink">
                        Back to the queue
                      </Link>
                    </div>
                  </div>
                </div>
              ) : null}

              {result?.kind === "failed" && (
                <div className="flex flex-col gap-3">
                  <div className="note note-bad">
                    <Icon name="alert" />
                    <div>
                      <b>{draftReady.current ? "Not listed. Your decision is saved as a draft" : "Not listed"}</b>
                      The network did not accept the record. The impact creator sees no change yet. If it fails again, send the details below to an admin.
                    </div>
                  </div>
                  <button className="btn btn-primary btn-block" disabled={busy !== ""} onClick={() => (setResult(null), void decide("approve"))}>
                    <Icon name="refresh" />
                    Try to list again
                  </button>
                  <details className="card p-4" open>
                    <summary className="cursor-pointer font-semibold">Details</summary>
                    <p className="mt-2 break-words text-[0.9375rem] text-muted">
                      {when(result.at)}: {result.error}
                    </p>
                    <CopyButton value={`${when(result.at)} ${s.id}: ${result.error}`} label="Copy the error text" />
                  </details>
                </div>
              )}

              {waiting && result?.kind !== "taken" && result?.kind !== "approve" && result?.kind !== "reject" && (
                <Decision
                  loaded={draftLoaded}
                  v02={v02}
                  draft={draft}
                  onDraft={onDraft}
                  savedAt={savedAt}
                  saveError={saveError}
                  counted={counted}
                  prices={w.consequence}
                  claim={{ view: w.partnerClaim, named: s.createdAt, record: !!typedCleanup(draft) }}
                  busy={busy}
                  error={error}
                  onDecide={(d) => void decide(d)}
                  onAddNote={() => void addNote()}
                  notes={w.notes}
                  others={others}
                  cleanup={{ shown: takesRecord(w.partnerClaim), result: cleanupResult, checking, onCheck: () => void checkCleanup() }}
                />
              )}

              {!waiting && !result && (
                <div id="decision" className={`note scroll-mt-20 ${s.status === "rejected" ? "note-bad" : withdrawn ? "!border-line !bg-transparent" : "note-ok"}`}>
                  <Icon name={s.status === "rejected" ? "x" : withdrawn ? "clock" : "check"} />
                  <div>
                    <b>
                      {s.status === "rejected" ? "Rejected" : `${withdrawn ? "Was verified" : "Verified"}${s.proofLevel && levelName(s.proofLevel) ? ` at level ${levelName(s.proofLevel)!.n}` : ""}`}
                      {lastDecision?.by ? ` by ${lastDecision.by}` : ""}
                      {lastDecision ? `, ${when(lastDecision.at)}` : ""}
                    </b>
                    {lastDecision?.note ? `Public reason: ${lastDecision.note}` : "No public reason was written."}
                  </div>
                </div>
              )}

              {!waiting && w.withdrawal && <WithdrawAsk view={w.withdrawal} onChanged={() => void load()} />}

              {!waiting && w.notes.length > 0 && (
                <div className="vf-sec">
                  <h3 className="text-title">Team notes</h3>
                  <ul className="flex flex-col gap-2">
                    {w.notes.map((n) => (
                      <li key={n.id} className="rounded-xl bg-raised px-3 py-2 text-[0.9375rem]">
                        <div className="text-sm text-subtle">
                          {n.by}, {when(n.at)}
                        </div>
                        <div className="whitespace-pre-wrap break-words">{n.body}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <ol className="vf-timeline" aria-label="Timeline">
                {w.timeline.map((e, i) => {
                  const text = e.kind === "log" ? describeLine(e.line) : { title: e.title, detail: e.detail };
                  // A partner's answer reads as one sentence: who, of which partner, signed what.
                  if (e.kind === "log" && e.line.action === "partner_confirm_impact" && w.partnerClaim) {
                    return (
                      <li key={i}>
                        <span className="text-subtle">{when(e.at)}</span>, {e.by ?? "A team member"} of {w.partnerClaim.name} {text.detail}
                      </li>
                    );
                  }
                  return (
                    <li key={i}>
                      <span className="text-subtle">{when(e.at)}</span>, {text.title.toLowerCase()} <span className="text-subtle">by {e.by ?? "unknown"}</span>
                      {text.detail && <div className="whitespace-pre-wrap break-words text-sm text-muted">{text.detail}</div>}
                    </li>
                  );
                })}
              </ol>
            </aside>
          </div>

          {waiting && !result && (
            <div className="buybar">
              <div className="min-w-0">
                <span className="label">Your decision</span>
                <b>{chosen ? `Level ${chosen.n}: ${chosen.name}` : v02 ? "No level chosen yet" : "Approve or reject"}</b>
              </div>
              <a href="#decision" className="btn btn-primary btn-sm">
                Go to decision
              </a>
            </div>
          )}
        </>
      )}
    </main>
  );
}
