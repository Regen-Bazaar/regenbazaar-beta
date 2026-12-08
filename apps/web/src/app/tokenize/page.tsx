"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { stringToHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import {
  computeImpactValueV02,
  computePriceV02,
  costToUsd,
  isCommunityAction,
  ruleBasedExtract as extractAll,
  type Ecosystem,
  type ExtractedActionV02,
  type ImpactDomain,
} from "@rb/impact-engine";
import { useNetwork } from "../../components/NetworkProvider";
import { payCoin } from "../../lib/networks";
import { Icon } from "../../components/ui/Icon";
import { Emblem } from "../../components/ui/Emblem";
import { Sheet } from "../../components/ui/Sheet";
import { Stepper } from "../../components/tokenize/parts";
import { StepActions, StepCost, StepProof, StepWhat, StepWhere } from "../../components/tokenize/Steps";
import { DraftStart } from "../../components/tokenize/Drafts";
import { Note } from "../../components/ui/Note";
import { canStore, isEmptyForm, loadDrafts, newDraftId, removeDraft, sanitizeForm, saveDraft, savedText, type Draft } from "../../lib/tokenize/draft";
import { HowCounted, ReviewStep, Sent, Summary, WhatNext, type Derived } from "../../components/tokenize/Review";
import { fmt } from "../../lib/impact-view";
import { sdgNumbers } from "../../lib/sdg";
import {
  EMPTY_FORM,
  LAST_STEP,
  STEPS,
  buildCost,
  checkForm,
  exampleForm,
  expectedLevel,
  NO_KEPT_PHOTOS,
  type KeptPhotos,
  problemsOfStep,
  registryOf,
  toSubmitBody,
  type TokenizeForm,
} from "../../lib/tokenize/form";
import type { LinkState } from "../../lib/tokenize/links";
import type { PhotoRef } from "../../lib/media-limits";
import { SUBMIT_STATEMENT, reportResource } from "../../lib/creator-constants";
import { NONCE_TTL_MS } from "../../lib/validator-constants";
import { useConnectWallet } from "../../components/useConnectWallet";
import { PartnerPick } from "../../components/tokenize/PartnerPick";
import { pickProblem } from "../../lib/partner-pick";
import type { OfferedPartner } from "../../lib/partner-claim";
import "./tokenize.css";

// Only Community-layer actions are offered; parked ones (need capital or professionals) are not scored.
const ruleBasedExtract = (text: string) => extractAll(text).filter((a) => isCommunityAction(a.actionType));

export default function Tokenize() {
  const NETWORK = useNetwork();
  const { address, connector } = useAccount();
  const { connectAny, isPending: connecting } = useConnectWallet();
  const [f, setF] = useState<TokenizeForm>(EMPTY_FORM);
  const set = (patch: Partial<TokenizeForm>) => setF((cur) => ({ ...cur, ...patch }));
  // The payout wallet is always the connected wallet: the report is signed with it before sending.
  useEffect(() => {
    setF((cur) => (cur.payoutWallet === (address ?? "") ? cur : { ...cur, payoutWallet: address ?? "" }));
  }, [address, f.payoutWallet]);
  const [step, setStep] = useState(0);
  // Steps the creator has already tried to leave: their errors are shown from then on.
  const [tried, setTried] = useState<boolean[]>([]);
  // Which reader produced the list: "pending" while the AI is asked, "ai", or "keywords" (the AI did not answer or found nothing).
  const [reader, setReader] = useState<"pending" | "ai" | "keywords">("pending");
  const edited = useRef(false); // the creator changed the list: a late AI answer must not overwrite it
  const textNow = useRef("");
  textNow.current = f.description;
  const readStarted = useRef<string | null>(null); // the text the AI was last asked about
  const stepNow = useRef(0);
  stepNow.current = step;
  const top = useRef<HTMLDivElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Drafts: kept in this browser only (lib/tokenize/draft.ts). "start" shows the drafts found on opening.
  const [phase, setPhase] = useState<"loading" | "start" | "form" | "edit-error">("loading");
  // "Edit and send again" (/tokenize?edit=<id>): a rejected impact, filled from the server, sent back to the same row.
  // Nothing is saved on the device in this mode; the impact itself is the draft.
  const [edit, setEdit] = useState<{ id: string; photos: KeptPhotos; network: string | null; chainId: number | null } | null>(null);
  const [editError, setEditError] = useState<{ text: string; signIn: boolean } | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [canSave, setCanSave] = useState(true);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const draftId = useRef<string>("");
  useEffect(() => {
    const editId = new URLSearchParams(window.location.search).get("edit");
    if (editId !== null) {
      if (!/^[0-9a-f-]{36}$/i.test(editId)) {
        setEditError({ text: "This link does not name an impact.", signIn: false });
        setPhase("edit-error");
        return;
      }
      fetch(`/api/submissions/${editId}/edit`, { cache: "no-store" })
        .then(async (r) => {
          const b = (await r.json().catch(() => ({}))) as { form?: unknown; photos?: Partial<KeptPhotos>; network?: string | null; chainId?: number | null; error?: string };
          const form = r.ok ? sanitizeForm(b.form) : null;
          if (!form) {
            setEditError({ text: r.status === 401 ? "Sign in with your payout wallet to edit this impact." : (b.error ?? "This impact cannot be edited now."), signIn: r.status === 401 });
            setPhase("edit-error");
            return;
          }
          draftId.current = editId;
          setEdit({
            id: editId,
            photos: { count: typeof b.photos?.count === "number" ? b.photos.count : 0, datedAndPlaced: b.photos?.datedAndPlaced === true },
            network: typeof b.network === "string" ? b.network : null,
            chainId: typeof b.chainId === "number" ? b.chainId : null,
          });
          setF(form);
          setReader("ai");
          setPhase("form");
        })
        .catch(() => {
          setEditError({ text: "Our server did not answer. Try again in a minute.", signIn: false });
          setPhase("edit-error");
        });
      return;
    }
    const ok = canStore(typeof window === "undefined" ? null : window.localStorage);
    setCanSave(ok);
    const found = ok ? loadDrafts(window.localStorage) : [];
    setDrafts(found);
    draftId.current = newDraftId();
    setPhase(found.length ? "start" : "form");
  }, []);
  // Saving happens by itself a moment after each change. An untouched form is not a draft.
  useEffect(() => {
    if (phase !== "form" || !canSave || edit || isEmptyForm(f)) return;
    const t = setTimeout(() => {
      const at = new Date().toISOString();
      if (saveDraft(window.localStorage, { id: draftId.current, savedAt: at, step, form: f })) setSavedAt(at);
      else {
        setCanSave(false);
        setSavedAt(null);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [f, step, phase, canSave, edit]);
  const [copied, setCopied] = useState(false);
  const changePhotos = useCallback((fn: (cur: PhotoRef[]) => PhotoRef[]) => setF((cur) => ({ ...cur, photos: fn(cur.photos) })), []);

  // Re-read the text when it changes, unless the creator has already edited the list for this text.
  useEffect(() => {
    if (step !== 1 || f.description === f.actionsFromText) return;
    const asked = f.description;
    readStarted.current = asked;
    const keywords = ruleBasedExtract(asked);
    set({ actions: keywords, actionsFromText: asked });
    setReader("pending");
    edited.current = false;
    fetch("/api/extract", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ description: asked }) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no answer"))))
      .then((b: { reader?: string; actions?: ExtractedActionV02[] }) => {
        if (textNow.current !== asked) return; // the text changed meanwhile
        if (b.reader === "ai" && Array.isArray(b.actions) && b.actions.length > 0) {
          const fromAi = b.actions;
          if (!edited.current && stepNow.current === 1) set({ actions: fromAi }); // never swap the list after the creator moved on
          setReader("ai");
        } else setReader("keywords");
      })
      .catch(() => {
        if (textNow.current === asked) setReader("keywords");
      });
  }, [step, f.description, f.actionsFromText]);
  // What our server saw when it tried to open each link, for the period typed at that moment. Kept out of the form:
  // it is a reading, not something the creator entered.
  const [linkStates, setLinkStates] = useState<Record<string, LinkState>>({});
  const period = `${f.periodStart}|${f.periodEnd}`;
  const periodNow = useRef(period);
  periodNow.current = period;
  const checkLink = useCallback((url: string) => {
    const key = `${url}|${periodNow.current}`;
    const [periodStart, periodEnd] = periodNow.current.split("|");
    setLinkStates((m) => ({ ...m, [key]: { state: "checking" } }));
    fetch("/api/link-check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url, periodStart: periodStart || undefined, periodEnd: periodEnd || undefined }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("no answer"))))
      .then((b: LinkState) => {
        const ok =
          b.state === "ok" || b.state === "no_date" || b.state === "closed" || (b.state === "outside" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) && (b.side === "early" || b.side === "late"));
        setLinkStates((m) => ({ ...m, [key]: ok ? b : { state: "unknown" } }));
      })
      .catch(() => setLinkStates((m) => ({ ...m, [key]: { state: "unknown" } })));
  }, []);
  useEffect(() => {
    if (step !== 3) return;
    for (const url of f.links) if (!linkStates[`${url}|${period}`]) checkLink(url);
    // linkStates is read, not watched: a finished check must not start another one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, f.links, period, checkLink]);
  const closed = useMemo(() => new Set(f.links.filter((l) => linkStates[`${l}|${period}`]?.state === "closed")), [f.links, linkStates, period]);

  const d: Derived = useMemo(() => {
    const scored = f.actionsFromText === f.description ? f.actions : ruleBasedExtract(f.description);
    const iv = computeImpactValueV02(scored, {
      country: f.country || undefined,
      ecosystem: (f.ecosystem || undefined) as Ecosystem | undefined,
      adjacentToHabitat: f.adjacent || undefined,
      registry: f.registry && f.registry !== "none" ? registryOf(f) : undefined,
    });
    const cost = buildCost(f);
    const kept = edit?.photos ?? NO_KEPT_PHOTOS;
    const level = expectedLevel(f, closed, kept);
    return {
      scored,
      iv,
      costUsd: cost ? costToUsd(cost) : null,
      price: level > 0 ? computePriceV02(iv.impactValue, level >= 2 ? "P2" : "P1", cost) : null,
      level,
      photos: f.photos.length + kept.count,
    };
  }, [f, closed, edit]);

  // Partners an impact can name. A sending again stays on its first network.
  const chainId = edit?.chainId ?? NETWORK.chain.id;
  const [offered, setOffered] = useState<OfferedPartner[] | null>(null);
  useEffect(() => {
    fetch("/api/partners/offered", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((list) => setOffered(Array.isArray(list) ? (list as OfferedPartner[]) : null))
      .catch(() => setOffered(null)); // the form works without the question; the server checks a named partner again
  }, []);
  // /tokenize?partner=<slug>: the partner's own link preselects it, once, if nothing is chosen yet.
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || phase !== "form" || !offered || edit) return;
    preselected.current = true;
    const slug = new URLSearchParams(window.location.search).get("partner");
    const p = slug ? offered.find((x) => x.slug === slug && x.open && (!x.chainIds || x.chainIds.includes(chainId))) : undefined;
    if (p) setF((cur) => (cur.partnerId ? cur : { ...cur, partnerId: p.id }));
  }, [offered, phase, edit, chainId]);
  const partnerGone = pickProblem(offered, f.partnerId, chainId);
  const problems = useMemo(
    () => (partnerGone ? [...checkForm(f), { step: 0, field: "partner", text: partnerGone.title, fix: "Choose the partner again" }] : checkForm(f)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the problem is a new object each time; its title says what changed
    [f, partnerGone?.title],
  );
  const here = problemsOfStep(problems, step);
  const err = (field: string) => (tried[step] ? here.find((p) => p.field === field)?.text : undefined);

  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ id: string; title: string; area: ImpactDomain | ""; sdgs: number[] } | null>(null);

  function goTo(n: number) {
    setStep(n);
    setSendError(null);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  }

  // The text is the one thing later steps cannot work without; everything else can be fixed from the review step.
  const blocked = step === 0 && here.some((p) => p.field === "description");
  function next() {
    setTried((t) => Object.assign([...t], { [step]: true }));
    if (blocked) {
      document.getElementById("desc")?.focus();
      return;
    }
    goTo(step + 1);
  }

  // Sending = signing: the connected wallet signs a short message naming this site, the network and the hash of the
  // exact report text sent. Nothing goes on-chain and it costs nothing; the server takes the payout wallet from the
  // signature and keeps the signature with the report.
  async function send() {
    if (sending) return;
    // Connecting comes first: without a wallet the form always lacks its payout wallet.
    if (!address || !connector) {
      if (!connectAny()) setSendError("No wallet found. Install a browser wallet or use a phone wallet.");
      return;
    }
    if (problems.length) return;
    setSending(true);
    setSendError(null);
    try {
      // A sending again goes to the same impact, on the network it was first sent on.
      const report = JSON.stringify({ ...(edit ? toSubmitBody(f) : toSubmitBody(f, draftId.current)), payoutWallet: address });
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error(n.status === 429 ? "Too many attempts. Try again later." : "Our server did not answer.");
      const { nonce } = (await n.json()) as { nonce: string };
      const now = new Date();
      const message = createSiweMessage({
        address,
        chainId: edit?.chainId ?? NETWORK.chain.id, // the network the report is listed on, not the one the wallet happens to be on
        domain: window.location.host,
        nonce,
        uri: window.location.origin,
        version: "1",
        statement: SUBMIT_STATEMENT,
        resources: [reportResource(report)],
        issuedAt: now,
        expirationTime: new Date(now.getTime() + NONCE_TTL_MS),
      });
      // Ask the wallet directly (as sign-in does): a signed message is valid whatever network the wallet is on.
      const provider = (await connector.getProvider()) as { request(args: { method: string; params: unknown[] }): Promise<unknown> };
      let signature: string;
      try {
        signature = (await provider.request({ method: "personal_sign", params: [stringToHex(message), address] })) as string;
      } catch (e) {
        const m = e instanceof Error ? e.message : "";
        throw new Error(/user (rejected|denied)|rejected/i.test(m) ? "You closed the request in your wallet. Nothing was sent." : "Your wallet did not sign. Try again.");
      }
      const signedBody = JSON.stringify({ report, message, signature });
      if (edit) {
        const res = await fetch(`/api/submissions/${edit.id}/edit`, { method: "POST", headers: { "content-type": "application/json" }, body: signedBody });
        const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
        if (!res.ok || !data.id) throw new Error(data.error ?? "Our server did not answer.");
        window.location.assign(`/submission/${edit.id}`);
        return;
      }
      const res = await fetch("/api/submissions", { method: "POST", headers: { "content-type": "application/json" }, body: signedBody });
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !data.id) throw new Error(data.error ?? "Our server did not answer.");
      setSent({ id: data.id, title: f.title.trim(), area: (f.domain || d.iv.primaryDomain || "") as ImpactDomain | "", sdgs: sdgNumbers(d.iv.frameworkTags.sdg) });
      if (canSave) removeDraft(window.localStorage, draftId.current);
      draftId.current = newDraftId();
      setSavedAt(null);
      setF(EMPTY_FORM);
      setStep(0);
      setTried([]);
      window.scrollTo(0, 0);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Our server did not answer.");
    } finally {
      setSending(false);
    }
  }

  if (sent) return <Sent id={sent.id} title={sent.title} area={sent.area} sdgs={sent.sdgs} onAnother={() => setSent(null)} />;

  if (phase !== "form") {
    return (
      <main className="page-wrap py-8 md:py-12">
        <div className="tk-head">
          <h1>{phase === "edit-error" ? "Edit and send again" : "Tokenize impact"}</h1>
        </div>
        {phase === "edit-error" && editError && (
          <div className="tk-side tk-narrow">
            <Note tone="bad" title="This impact cannot be opened for editing">
              {editError.text}
            </Note>
            <Link href="/my-impacts" className="btn btn-secondary">
              <Icon name="grid" />
              {editError.signIn ? "Sign in on My impacts" : "See my impacts"}
            </Link>
          </div>
        )}
        {phase === "start" && (
          <DraftStart
            drafts={drafts}
            onContinue={(dr) => {
              draftId.current = dr.id;
              setF(dr.form);
              setStep(dr.step);
              setSavedAt(dr.savedAt);
              setReader("ai");
              setTried([]);
              setPhase("form");
            }}
            onNew={() => setPhase("form")}
            onRemove={(dr) => {
              // The draft's photos leave our server with it; a lost request is covered by the 7 day clean-up.
              for (const ph of dr.form.photos) {
                void fetch(`/api/media/${ph.id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ holding: dr.id }) }).catch(() => undefined);
              }
              removeDraft(window.localStorage, dr.id);
              const rest = drafts.filter((x) => x.id !== dr.id);
              setDrafts(rest);
              if (rest.length === 0) setPhase("form");
            }}
          />
        )}
      </main>
    );
  }

  const actionsCount = d.scored.length;
  const stepNote = tried[step] && step < LAST_STEP && here.length > 0;
  // A list that was not read on this visit (the example, later a restored draft) is shown as it is.
  const isReading = step === 1 && (f.description !== f.actionsFromText || (reader === "pending" && readStarted.current === f.description));

  return (
    <main className="page-wrap py-8 md:py-12">
      <div className="tk-head">
        <h1>{edit ? "Edit and send again" : "Tokenize impact"}</h1>
        {!edit && (
          <button
            type="button"
            className="textlink"
            onClick={() => {
              setF((cur) => ({ ...exampleForm(address), partnerId: cur.partnerId }));
              setReader("ai");
              setTried([]);
            }}
          >
            Fill example
          </button>
        )}
      </div>

      <div className="tk-cols">
        <div className="tk-side" ref={top} style={{ scrollMarginTop: "calc(var(--rb-appbar-h) + 16px)" }}>
          <Stepper step={step} saved={!edit && canSave && savedAt ? `Draft saved ${savedText(savedAt)} on this device` : undefined} />
          {edit && step === 0 && (
            <Note title="Correct what the validator pointed out">Your changes are sent when you press Send again on the last step. Until then the impact stays as it was.</Note>
          )}
          {!canSave && !edit && (
            <>
              <Note title="This device does not let us save your draft">Finish in one go, or keep a copy of your text.</Note>
              {f.description.trim() && (
                <button
                  type="button"
                  className="textlink self-start"
                  onClick={() => {
                    navigator.clipboard?.writeText(f.description).then(
                      () => setCopied(true),
                      () => setCopied(false),
                    );
                  }}
                >
                  <Icon name="copy" />
                  {copied ? "Copied" : "Copy my text"}
                </button>
              )}
            </>
          )}
          {stepNote && (
            <div className="note note-bad" role="alert">
              <Icon name="alert" />
              <div>
                <b>
                  {here.length} {here.length === 1 ? "thing" : "things"} to fix on this step
                </b>
              </div>
            </div>
          )}
          <div className={`tk-side ${step === 0 || step === 4 ? "tk-narrow" : ""}`}>
            {step === 0 && (
              <>
                <StepWhat f={f} set={set} err={err} saleSymbol={payCoin(NETWORK).symbol} connected={address} />
                <PartnerPick list={offered} value={f.partnerId} chainId={chainId} onChange={(partnerId) => set({ partnerId })} />
              </>
            )}
            {step === 1 && (
              <StepActions
                f={f}
                set={set}
                err={err}
                reader={isReading ? "pending" : reader === "pending" ? "ai" : reader}
                flags={d.iv.flags}
                detected={d.iv.primaryDomain}
                onUpdate={(i, patch) => {
                  edited.current = true;
                  setF((cur) => ({ ...cur, actions: cur.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
                }}
                onRemove={(i) => {
                  edited.current = true;
                  setF((cur) => ({ ...cur, actions: cur.actions.filter((_, j) => j !== i) }));
                }}
                onAdd={(a) => {
                  edited.current = true;
                  setF((cur) => ({ ...cur, actions: [...cur.actions, a] }));
                }}
                onBackToText={() => goTo(0)}
              />
            )}
            {step === 2 && <StepWhere f={f} set={set} err={err} />}
            {step === 3 && <StepProof f={f} set={set} err={err} level={d.level} linkStates={(url) => linkStates[`${url}|${period}`]} onCheck={checkLink} holding={draftId.current} changePhotos={changePhotos} keptPhotos={edit?.photos.count} />}
            {step === 4 && <StepCost f={f} set={set} err={err} costUsd={d.costUsd} uplift={d.price ? Math.max(0, d.price.e - 1) : 0} />}
            {step === LAST_STEP && <ReviewStep f={f} d={d} problems={problems} closedLinks={closed.size} goTo={goTo} networkName={edit?.network ?? NETWORK.chain.name} networkFixed={!!edit?.network} seed={draftId.current} sending={sending} sendError={sendError} draftSaved={!edit && canSave && savedAt !== null} partner={partnerGone ? null : (offered?.find((x) => x.id === f.partnerId) ?? null)} />}
          </div>

          {!(step === 1 && !isReading && f.actions.length === 0) && (
            <div className={`tk-nav ${step === 0 ? "one" : ""}`}>
              {step > 0 && (
                <button type="button" className="btn btn-secondary" onClick={() => goTo(step - 1)} disabled={sending}>
                  <Icon name="back" />
                  Back
                </button>
              )}
              {step < LAST_STEP ? (
                <button type="button" className="btn btn-primary" onClick={next} disabled={(step === 0 && (!f.description.trim() || !!partnerGone)) || isReading}>
                  Next: {STEPS[step + 1]}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={send}
                  disabled={sending || connecting || (address ? problems.length > 0 : problems.some((p) => p.field !== "payoutWallet"))}
                >
                  <Icon name={address ? "sign" : "wallet"} />
                  {!address ? (connecting ? "Connecting…" : "Connect wallet to sign") : sending ? "Confirm in your wallet…" : edit || sendError ? "Sign and send again" : "Sign and send"}
                </button>
              )}
            </div>
          )}
          {step === 0 && !f.description.trim() && (
            <p className="hint">
              <Icon name="text" />
              <span>Describe what you did to go on.</span>
            </p>
          )}
          {step === LAST_STEP && problems.length > 0 && (
            <p className="hint">
              <Icon name="alert" />
              <span>
                Sending opens after the {problems.length === 1 ? "fix" : "fixes"} above.
              </span>
            </p>
          )}
        </div>

        <aside className="tk-side tk-aside" aria-label="Your impact so far">
          {step < LAST_STEP ? (
            <>
              <span className="tk-label">Your impact so far</span>
              <Summary f={f} d={d} full={step >= 3} seed={draftId.current} />
              {step >= 1 && <HowCounted f={f} d={d} />}
            </>
          ) : (
            <WhatNext />
          )}
        </aside>
      </div>

      {step > 0 && step < LAST_STEP && actionsCount > 0 && (
        <>
          <div className="tk-sofar-room" aria-hidden="true" />
          <button type="button" className="tk-sofar" onClick={() => setPreviewOpen(true)} aria-label="Preview your impact so far">
            <Emblem seed={draftId.current} domain={f.domain || d.iv.primaryDomain || null} sdgs={sdgNumbers(d.iv.frameworkTags.sdg)} className="tk-sofar-emblem" />
            <span>
              <b>
                {actionsCount} {actionsCount === 1 ? "action" : "actions"}
                {d.photos > 0 ? `, ${d.photos} ${d.photos === 1 ? "photo" : "photos"}` : ""}
                {f.links.length > 0 ? `, ${f.links.length} ${f.links.length === 1 ? "link" : "links"}` : ""}
              </b>
              <span className="tk-label">IV {fmt(d.iv.impactValue)}</span>
            </span>
            <Icon name="eye" />
          </button>
          <Sheet open={previewOpen} onClose={() => setPreviewOpen(false)} title="Your impact so far">
            <div className="tk-side">
              <Summary f={f} d={d} full={step >= 3} seed={draftId.current} />
              <HowCounted f={f} d={d} />
            </div>
          </Sheet>
        </>
      )}
    </main>
  );
}
