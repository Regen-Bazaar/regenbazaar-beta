"use client";

// /partner/join: the terms in plain words, the payout wallet and one signature. The server rebuilds the signed
// statement from the record, so nothing typed here can change the partner, the share or the terms.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { getAddress, isAddress } from "viem";
import { createSiweMessage } from "viem/siwe";
import { NONCE_TTL_MS } from "../../lib/validator-constants";
import { RESALE_FEE_BPS, RESALE_PARTNER_BPS, RESALE_ROYALTY_BPS, bpsToPercent } from "../../lib/partner-share";
import { OUR_RIGHTS, PROMISES, TERMS_VERSION, acceptStatement, termsHash, walletStatement } from "../../lib/partner-terms";
import { CreatorSignIn, useCreatorSession } from "../my-impact/CreatorSignIn";
import { FeedbackButton } from "../feedback/FeedbackButton";
import { SPLIT_COLORS, SplitBar } from "../impact/parts";
import { useConnectWallet } from "../useConnectWallet";
import { Icon, type IconName } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { PartnerLogo } from "./PartnerBits";
import { TermsText } from "./TermsText";
import { CLOSED, useSignAt } from "./useSignAt";
import "./partners.css";
import "./cabinet.css";

type Kind = "same" | "other" | "safe";
type Signed = { message: string; signature: string };
type Partner = { id: string; name: string; logoPath: string | null; feeBps: number; existing: boolean };
type Info =
  | { state: "unknown" | "replaced" }
  | { state: "used" | "expired"; expiresAt: string; usedByYou: boolean }
  | { state: "open"; wallet: string | null; partner: Partner; recordWallet: { address: string; safe: boolean; refusal: string | null } | null };
type SafeState = { checking: boolean; ok?: { networks: string[]; owners: number }; error?: string; again?: boolean };

const cut = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;
/** A wallet is shown in its checksummed form everywhere. */
const short = (w: string) => cut(isAddress(w, { strict: false }) ? getAddress(w) : w);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const OPTIONS: [Kind, IconName, string, (me: string) => string][] = [
  ["same", "user", "This wallet", (me) => `${me}, the one you signed in with`],
  ["other", "wallet", "Another wallet", () => "it signs once, to show it is yours"],
  ["safe", "users", "A shared wallet (Safe)", () => "several people approve each payment"],
];

export function PartnerJoin({ token }: { token: string }) {
  const session = useCreatorSession();
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/partner/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: token }), cache: "no-store" });
      if (!r.ok) throw new Error();
      setInfo((await r.json()) as Info);
    } catch {
      setFailed(true);
    }
  }, [token]);

  useEffect(() => {
    if (session.wallet !== undefined) void load();
  }, [session.wallet, load]);

  if (failed) {
    return (
      <Message icon="alert" title="This invitation cannot be read just now">
        <p>Nothing is lost. Try again in a minute.</p>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          <Icon name="refresh" />
          Try again
        </button>
      </Message>
    );
  }
  if (!info || session.wallet === undefined) {
    return (
      <div className="pc-col" aria-busy="true" aria-label="Loading">
        <span className="skel h-[72px] max-w-[640px]" />
        <span className="skel h-[240px]" />
      </div>
    );
  }
  if (info.state === "used") {
    return (
      <Message icon="link" title="This link was already used">
        <p>It works once. If you used it, your cabinet is open.</p>
        <Link className="btn btn-primary" href="/partner">
          Open the cabinet
        </Link>
        <FeedbackButton label="It was not you? Write to Regen Bazaar" about="invitation link already used" />
      </Message>
    );
  }
  if (info.state === "expired") {
    return (
      <Message icon="clock" title={`This link ended on ${day(info.expiresAt)}`}>
        <p>A link works for 14 days. Ask for a new one; nothing you agreed is lost.</p>
        <FeedbackButton label="Write to Regen Bazaar" className="btn btn-primary" about="invitation link ended" />
      </Message>
    );
  }
  if (info.state !== "open") {
    return (
      <Message icon="link" title="This link does not work">
        <p>It may have been replaced by a newer one. Use the latest link you were sent.</p>
        <FeedbackButton label="Write to Regen Bazaar" className="btn btn-primary" about="invitation link does not work" />
      </Message>
    );
  }

  const p = info.partner;
  if (!session.wallet || !info.wallet) {
    return (
      <>
        <h1>Partner invitation</h1>
        <div className="narrow pc-col">
          <CreatorSignIn
            partner="button"
            head={
              <div className="walletbox">
                <PartnerLogo partner={p} />
                <div>
                  <b>{p.name}</b>
                  <span className="label">{p.existing ? "asks you to confirm its terms" : "is invited to become a partner"}</span>
                </div>
              </div>
            }
            text="The wallet you use becomes the owner of the partner page."
            onSignedIn={() => void session.refresh()}
          />
        </div>
      </>
    );
  }
  return <Terms key={info.wallet} token={token} partner={p} me={info.wallet} recordWallet={info.recordWallet} reload={load} />;
}

function Message({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <>
      <h1>Partner invitation</h1>
      <div className="narrow">
        <div className="card state">
          <span className="medal medal-off">
            <Icon name={icon} />
          </span>
          <h2>{title}</h2>
          {children}
        </div>
      </div>
    </>
  );
}

/** Signs with the wallet at `expected`: the one in use, or, with email sign-in on, any wallet connected through it. */
function useSiwe() {
  const { chainId } = useAccount();
  const signAt = useSignAt();
  return useCallback(
    async (statement: string, expected: string, wrong: (got: string) => string): Promise<Signed> => {
      const wallet = await signAt(expected, wrong);
      const n = await fetch("/api/creator/nonce", { method: "POST" });
      if (!n.ok) throw new Error("Signing could not start. Nothing was saved.");
      const { nonce } = (await n.json()) as { nonce: string };
      const now = new Date();
      const message = createSiweMessage({ address: wallet.account, chainId: chainId ?? 421614, domain: window.location.host, nonce, uri: window.location.origin, version: "1", statement, issuedAt: now, expirationTime: new Date(now.getTime() + NONCE_TTL_MS) });
      return { message, signature: await wallet.sign(message) };
    },
    [chainId, signAt],
  );
}

function Terms({ token, partner, me, recordWallet, reload }: { token: string; partner: Partner; me: string; recordWallet: { address: string; safe: boolean; refusal: string | null } | null; reload: () => Promise<void> }) {
  const router = useRouter();
  const sign = useSiwe();
  const { isConnected } = useAccount();
  const { connectAny } = useConnectWallet();
  const [kind, setKind] = useState<Kind>("same");
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [safe, setSafe] = useState<SafeState>({ checking: false });
  const [proof, setProof] = useState<{ for: string; signed: Signed } | null>(null);
  const [busy, setBusy] = useState<"" | "proof" | "terms">("");
  const [error, setError] = useState("");
  const [proofError, setProofError] = useState("");
  const [full, setFull] = useState(false);
  const [noName, setNoName] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const typed = address.trim().toLowerCase();
  const typedOk = isAddress(typed, { strict: false });
  // A working partner keeps the wallet on its record; a new one chooses.
  const record = recordWallet?.address.toLowerCase() ?? "";
  const recordKind: Kind | null = recordWallet ? (record === me ? "same" : recordWallet.safe ? "safe" : "other") : null;
  const chosen: Kind = recordKind ?? kind;
  const payout = recordKind ? record : chosen === "same" ? me : typedOk ? typed : "";

  const checkSafe = useCallback(
    async (a: string) => {
      setSafe({ checking: true });
      const r = await fetch("/api/partner/join/safe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: token, address: a }) }).catch(() => null);
      const d = r ? ((await r.json().catch(() => ({}))) as { ok?: boolean; again?: boolean; error?: string; networks?: string[]; owners?: number }) : {};
      if (r?.ok && d.ok) setSafe({ checking: false, ok: { networks: d.networks ?? [], owners: d.owners ?? 0 } });
      else setSafe({ checking: false, error: d.error ?? "The address was not checked. Try again.", again: d.again ?? !r?.ok });
    },
    [token],
  );
  useEffect(() => {
    if (!recordKind && kind === "safe" && typedOk) void checkSafe(typed);
    else setSafe({ checking: false });
  }, [recordKind, kind, typed, typedOk, checkSafe]);

  const ready =
    !!payout &&
    !recordWallet?.refusal &&
    (chosen === "same" || (chosen === "other" && proof?.for === payout) || (chosen === "safe" && (recordKind ? true : !!safe.ok && payout !== me)));

  const signProof = async () => {
    if (!isConnected) return void connectAny();
    setBusy("proof");
    setProofError("");
    try {
      const signed = await sign(walletStatement(partner.id), payout, (got) => `The wallet in use is ${got}. Switch to ${short(payout)} in your wallet app and sign again.`);
      setProof({ for: payout, signed });
    } catch (e) {
      setProofError(e instanceof Error ? e.message : "Not signed.");
    } finally {
      setBusy("");
    }
  };

  const accept = async () => {
    // The button stays active without a name, so the press says what is missing.
    if (name.trim().length < 2) {
      setNoName(true);
      return void nameRef.current?.focus();
    }
    if (!isConnected) return void connectAny();
    setBusy("terms");
    setError("");
    try {
      const signed = await sign(acceptStatement({ partnerId: partner.id, feeBps: partner.feeBps, payoutWallet: payout }), me, (got) => `The wallet in use is ${got}. Switch to ${short(me)}, the one you signed in with.`);
      const r = await fetch("/api/partner/join/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ t: token, name: name.trim(), walletKind: chosen, payoutAddress: payout, signed, walletProof: chosen === "other" ? proof?.signed : undefined }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; partnerId?: string };
      if (!r.ok) {
        // A spent or ended link: show what became of it.
        if (r.status === 410) return void (await reload());
        // A wallet proof is good for a few minutes only.
        if (r.status === 401) setProof(null);
        throw new Error(d.error ?? "It was not saved. Try again.");
      }
      router.push(`/partner?p=${d.partnerId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "It was not saved. Try again.");
      setBusy("");
    }
  };

  const share = bpsToPercent(partner.feeBps);
  const button = (cls: string) => (
    <button type="button" className={cls} disabled={!ready || !!busy} onClick={() => void accept()}>
      <Icon name={busy === "terms" ? "spin" : "sign"} />
      {busy === "terms" ? "Confirm in your wallet…" : "Sign the terms"}
    </button>
  );
  const proofBlock = (cls: string) => proof?.for === payout && payout ? (
    <span className="fact">
      <Icon name="check" />
      This wallet signed that it is yours
    </span>
  ) : (
    <>
      <button type="button" className={cls} disabled={!payout || payout === me || !!busy} onClick={() => void signProof()}>
        <Icon name={busy === "proof" ? "spin" : "sign"} />
        {busy === "proof" ? "Confirm in your wallet…" : "Sign with that wallet"}
      </button>
      <p className="hint !mt-0">
        <Icon name="switch" />
        <span>Switch to it in your wallet app, then come back here.</span>
      </p>
      {proofError && (
        <p className="errtxt" role="alert">
          <Icon name="alert" />
          <span>{proofError}</span>
        </p>
      )}
    </>
  );
  const otherProof = () => proofBlock("btn btn-secondary btn-sm self-start");
  const field = (label: string, bad: boolean, unchecked = false) => (
    <label>
      <span className="field-label">{label}</span>
      <textarea className={`field font-mono ${unchecked ? "field-unchecked" : ""}`} rows={2} value={address} aria-invalid={bad} placeholder="0x…" spellCheck={false} onChange={(e) => (setAddress(e.target.value.replace(/\s/g, "")), setProofError(""))} />
    </label>
  );
  const inner =
    kind === "other" ? (
      <div className="flex flex-col gap-3">
        {field("Its address", !!typed && (!typedOk || typed === me))}
        {typed === me && <p className="errtxt">That is the wallet you signed in with. Choose it above.</p>}
        {otherProof()}
      </div>
    ) : kind === "safe" ? (
      <div className="flex flex-col gap-3">
        {field("Safe address", (!!typed && !typedOk) || (!!safe.error && !safe.again), !!safe.again)}
        {safe.checking && <p className="hint !mt-0">Checking…</p>}
        {safe.ok && (
          <ul className="flex flex-col gap-1">
            <li className="fact">
              <Icon name="check" />
              It exists on {safe.ok.networks.join(", ")}
            </li>
            <li className="fact">
              <Icon name="check" />
              You are one of its {safe.ok.owners} owners
            </li>
          </ul>
        )}
        {safe.error && (
          <p className="errtxt" role="alert">
            <Icon name="alert" />
            <span>{safe.error}</span>
          </p>
        )}
        {safe.again && (
          <button type="button" className="btn btn-secondary btn-sm self-start" onClick={() => void checkSafe(typed)}>
            <Icon name="refresh" />
            Check again
          </button>
        )}
      </div>
    ) : null;

  return (
    <>
      <header className="pc-head">
        <PartnerLogo partner={partner} />
        <div>
          <h1 className={partner.name.length > 20 ? "long" : ""}>{recordWallet ? `Confirm the terms for ${partner.name}` : `Join as ${partner.name}`}</h1>
        </div>
      </header>
      <p className="jlead">{recordWallet ? `${partner.name} is already a partner. Sign the terms, and this wallet opens its cabinet.` : "Your local groups sell the good they have done here, and you get a share of each sale."}</p>
      <div className="pc-cols">
        <div className="pc-col">
          <section className="sec">
            <h2>Your share: {share} of each sale</h2>
            <div className="card pc-pad">
              <div className="psplit">
                <span>An impact creator sells an edition</span>
                <SplitBar partner={{ name: "You", feeBps: partner.feeBps }} />
              </div>
              <div className="psplit">
                <span>A buyer sells it on later</span>
                <Resale />
              </div>
              <p className="hint !mt-0">
                <Icon name="lock" />
                <span>The share never changes. It is paid to your wallet inside each purchase.</span>
              </p>
            </div>
          </section>
          <Rows title="You promise" icons={["list", "flag", "copy"]} rows={PROMISES} />
          <Rows title="Regen Bazaar may" icons={["pause", "alert", "calendar"]} rows={OUR_RIGHTS} />
        </div>
        <div className="pc-col">
          <section className="sec">
            <h2>Where your share goes</h2>
            {recordWallet ? (
              <>
                <div className="card pc-pad">
                  <div className="walletbox">
                    <span className="icbox">
                      <Icon name="wallet" />
                    </span>
                    <div>
                      <b className="mono">{short(record)}</b>
                      <span className="label">the payout wallet on your record</span>
                    </div>
                  </div>
                  {recordWallet.refusal ? (
                    <p className="errtxt" role="alert">
                      <Icon name="alert" />
                      <span>{recordWallet.refusal}</span>
                    </p>
                  ) : recordKind === "other" ? (
                    proofBlock("btn btn-primary btn-block")
                  ) : (
                    <span className="fact">
                      <Icon name="check" />
                      {recordKind === "same" ? "It is the wallet you signed in with" : "A Safe, and you are one of its owners"}
                    </span>
                  )}
                  {recordKind === "other" && proof?.for !== payout && <FeedbackButton label="Not your wallet? Write to Regen Bazaar" className="textlink self-start" about={partner.name} />}
                </div>
                <p className="hint">
                  <Icon name="lock" />
                  <span>The wallet cannot change on this page.</span>
                </p>
              </>
            ) : (
              <>
                <div className="popt" role="radiogroup" aria-label="Payout wallet">
                  {OPTIONS.map(([k, icon, title, sub]) => (
                    <div key={k}>
                      <button type="button" role="radio" aria-checked={kind === k} className={`opt ${kind === k ? "opt-on" : ""}`} onClick={() => (setKind(k), setError(""), setProofError(""))}>
                        <span className="icbox">
                          <Icon name={icon} />
                        </span>
                        <span>
                          <b>{title}</b>
                          <span className="label">{sub(short(me))}</span>
                        </span>
                        {kind === k ? <Icon name="check" /> : <span />}
                      </button>
                      {kind === k && inner && <div className="py-2">{inner}</div>}
                    </div>
                  ))}
                </div>
                <p className="hint">
                  <Icon name="users" />
                  <span>For an organisation a separate wallet is safer than one person&apos;s. If you signed in by email, name another wallet here.</span>
                </p>
              </>
            )}
          </section>
          <label>
            <span className="field-label">Your name</span>
            <input ref={nameRef} className="field" value={name} maxLength={80} autoComplete="name" aria-invalid={noName && name.trim().length < 2} onChange={(e) => setName(e.target.value)} />
            {noName && name.trim().length < 2 && (
              <span className="errtxt" role="alert">
                <Icon name="alert" />
                <span>Enter your name</span>
              </span>
            )}
            <span className="mt-1 block text-label text-subtle">Shown to your team and to Regen Bazaar.</span>
          </label>
          {error && (
            <p className={`note ${error.startsWith("Connect ") ? "" : "note-bad"}`} role="alert">
              <Icon name={error.startsWith("Connect ") ? "wallet" : "x"} />
              {error === CLOSED ? (
                <span>
                  <b>You closed the request in your wallet</b>
                  Nothing was signed and nothing changed.
                </span>
              ) : (
                <span>{error}</span>
              )}
            </p>
          )}
          {busy === "terms" && payout && (
            <div className="card pc-pad">
              <div className="walletbox">
                <PartnerLogo partner={partner} />
                <div>
                  <b>The message you sign</b>
                  <span className="label">for {window.location.host}</span>
                </div>
              </div>
              <dl className="dl">
                <div>
                  <dt>Partner</dt>
                  <dd>
                    {partner.name}
                    <br />
                    {partner.id}
                  </dd>
                </div>
                <div>
                  <dt>Share</dt>
                  <dd>{share} of each sale and resale</dd>
                </div>
                <div>
                  <dt>Payout wallet</dt>
                  <dd>{payout}</dd>
                </div>
                <div>
                  <dt>Terms</dt>
                  <dd>
                    version {TERMS_VERSION}, fingerprint {short(termsHash(partner.feeBps))}
                  </dd>
                </div>
              </dl>
            </div>
          )}
          <div className="jgo">{button("btn btn-primary btn-block")}</div>
          <div className="pc-links">
            <button type="button" className="textlink" onClick={() => setFull(true)}>
              <Icon name="text" />
              Read the full terms
            </button>
          </div>
          <p className="hint">
            <Icon name="lock" />
            <span>No fee, nothing goes on-chain. Check that the message names app.regenbazaar.com.</span>
          </p>
        </div>
      </div>
      <div className="buybar lg:!hidden">
        <div>
          <b className="num price">{share}</b>
          <span className="label">of each sale</span>
        </div>
        {button("btn btn-primary")}
      </div>
      <Sheet open={full} onClose={() => setFull(false)} title={`Partner terms, version ${TERMS_VERSION}`}>
        <TermsText feeBps={partner.feeBps} />
      </Sheet>
    </>
  );
}

function Rows({ title, icons, rows }: { title: string; icons: IconName[]; rows: [string, string][] }) {
  return (
    <section className="sec">
      <h2>{title}</h2>
      <div className="card pc-rows">
        {rows.map(([a, b], i) => (
          <div className="ev" key={a}>
            <span className="icbox">
              <Icon name={icons[i]} />
            </span>
            <div>
              <b>{a}</b>
              <span className="label">{b}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Who gets what when a buyer sells an edition on: the same bar as the first sale. */
function Resale() {
  const parts: [string, string, number][] = [
    ["Seller", "var(--rb-fg)", 10_000 - RESALE_ROYALTY_BPS - RESALE_PARTNER_BPS - RESALE_FEE_BPS],
    ["Impact creator", SPLIT_COLORS.creator, RESALE_ROYALTY_BPS],
    ["You", SPLIT_COLORS.partner, RESALE_PARTNER_BPS],
    ["Regen Bazaar", SPLIT_COLORS.platform, RESALE_FEE_BPS],
  ];
  return (
    <div>
      <div className="split" aria-hidden="true">
        {parts.map(([n, color, bps]) => (
          <i key={n} style={{ flex: bps, background: color }} />
        ))}
      </div>
      <div className="legend mt-2">
        {parts.map(([n, color, bps]) => (
          <span key={n}>
            <i className="dot" style={{ background: color }} />
            {n} <b>{bpsToPercent(bps)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}
