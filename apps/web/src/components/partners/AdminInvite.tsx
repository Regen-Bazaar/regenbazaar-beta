"use client";

// The admin's three invitation sheets on /verify/partners: invite a partner, the link shown once, and activation.
// Every action is signed by the admin's wallet; the server rebuilds the signed text from the record.
import { useCallback, useEffect, useState } from "react";
import { partnerShareError, bpsToPercent } from "../../lib/partner-share";
import { slugError, slugOf } from "../../lib/partner-slug";
import type { useWalletSign } from "../useWalletSign";
import { SplitBar } from "../impact/parts";
import { Icon, type IconName } from "../ui/Icon";
import { PartnerLogo } from "./PartnerBits";
import "./partners.css";
import "./cabinet.css";

type Sign = ReturnType<typeof useWalletSign>["signAction"];
export type MadeLink = { partnerId: string; name: string; token: string; expiresAt: string; recordWallet: string | null; contact?: string };
/** An invitation made from an application: its name is filled in, and the application is answered with it. */
export type FromApplication = { applicationId: string; name: string; contact: string };

export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const short = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;
const KINDS = { verifying: ["Checks the work itself", "it has its own verifier", "shield"], introducing: ["Brings its members", "it confirms who they are", "users"] } as const;
type Kind = keyof typeof KINDS;

/** Signs and sends one admin action. Throws with the words to show. */
export async function signAndSend<T>(sign: Sign, fields: Parameters<Sign>[0], url: string, body: Record<string, unknown>, adminToken: string): Promise<T> {
  const signed = await sign(fields);
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-admin-token": adminToken }, body: JSON.stringify({ ...body, signed }) }).catch(() => null);
  const d = r ? ((await r.json().catch(() => ({}))) as T & { error?: string }) : null;
  if (!r?.ok || !d) throw new Error(d?.error ?? "The change was not saved. Try again.");
  return d;
}

const message = (e: unknown) => (e instanceof Error ? e.message : "Not signed. Nothing was changed.");

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, IconName, string, string][]; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
      <span className="field-label !mb-0">{label}</span>
      {options.map(([v, icon, title, sub]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={`opt ${value === v ? "opt-on" : ""}`} onClick={() => onChange(v)}>
          <span className="icbox">
            <Icon name={icon} />
          </span>
          <span>
            <b>{title}</b>
            <span className="label">{sub}</span>
          </span>
          {value === v ? <Icon name="check" /> : <span />}
        </button>
      ))}
    </div>
  );
}

const VISIBILITY: [string, IconName, string, string][] = [
  ["public", "eye", "Public", "its page opens after activation"],
  ["test", "eyeoff", "Not public, a test partner", "it never gets a public page"],
];

function Address({ slug, isPublic, onChange }: { slug: string; isPublic: boolean; onChange: (v: string) => void }) {
  const bad = slug.length > 0 && slugError(slug);
  return (
    <label>
      <span className="field-label">Page address</span>
      <input className="field" value={slug} maxLength={80} spellCheck={false} aria-invalid={!!bad} onChange={(e) => onChange(e.target.value.toLowerCase())} />
      {bad ? (
        <span className="errtxt">{bad}</span>
      ) : (
        <span className="mt-1 block break-all text-label text-subtle">{isPublic ? `app.regenbazaar.com/partners/${slug}` : "No page opens at this address."}</span>
      )}
    </label>
  );
}

const Failed = ({ text }: { text: string }) =>
  text ? (
    <p className="errtxt" role="alert">
      <Icon name="alert" />
      <span>{text}</span>
    </p>
  ) : null;

export function InviteForm({ sign, adminToken, made, from }: { sign: Sign; adminToken: string; made: (l: MadeLink) => void; from?: FromApplication | null }) {
  const [name, setName] = useState(from?.name ?? "");
  const [kind, setKind] = useState<Kind>("verifying");
  const [typedSlug, setSlug] = useState<string | null>(null);
  const [visibility, setVisibility] = useState("public");
  const [share, setShare] = useState("2.5");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const slug = typedSlug ?? slugOf(name);
  const bps = /^\d{1,2}(\.\d{1,2})?$/.test(share.trim()) ? Math.round(Number(share) * 100) : NaN;
  const shareOk = !partnerShareError({ name: "partner", payoutAddress: "0x0000000000000000000000000000000000000001", feeBps: bps });
  const ready = name.trim().length >= 2 && !slugError(slug) && shareOk;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        setError("");
        const fields = { name: name.trim(), kind, feeBps: bps, slug, public: visibility === "public" };
        try {
          const d = await signAndSend<{ partnerId: string; link: { token: string; expiresAt: string } }>(sign, { action: "partner_invite", ...fields }, "/api/partners/invite", { ...fields, applicationId: from?.applicationId }, adminToken);
          made({ partnerId: d.partnerId, name: fields.name, ...d.link, recordWallet: null, contact: from?.contact });
        } catch (err) {
          setError(message(err));
          setBusy(false);
        }
      }}
    >
      <label>
        <span className="field-label">Name on the site</span>
        <input className="field" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <Choice label="Kind of partner" value={kind} onChange={(v) => setKind(v as Kind)} options={(Object.keys(KINDS) as Kind[]).map((k) => [k, KINDS[k][2], KINDS[k][0], KINDS[k][1]])} />
      <Address slug={slug} isPublic={visibility === "public"} onChange={setSlug} />
      <Choice label="Who sees it" value={visibility} onChange={setVisibility} options={VISIBILITY} />
      <label>
        <span className="field-label">Share of each sale, %</span>
        <input className="field" value={share} inputMode="decimal" aria-invalid={!shareOk} onChange={(e) => setShare(e.target.value)} />
        {shareOk ? <span className="mt-1 block text-label text-subtle">It is set once. 2.5% is the share for every partner now.</span> : <span className="errtxt">0.01 to 10.</span>}
      </label>
      {shareOk && (
        <div>
          <p className="mb-2 text-muted">When an edition is sold</p>
          <SplitBar partner={{ name: "Partner", feeBps: bps }} />
        </div>
      )}
      <Failed text={error} />
      <button className="btn btn-primary btn-block" disabled={!ready || busy}>
        <Icon name={busy ? "spin" : "sign"} />
        {busy ? "Confirm in your wallet…" : "Sign and make the link"}
      </button>
    </form>
  );
}

export function LinkView({ link }: { link: MadeLink }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const url = `${window.location.origin}/partner/join?t=${link.token}`;
  return (
    <div className="flex flex-col gap-4">
      <p className="linkbox">{url}</p>
      <button
        type="button"
        className="btn btn-primary btn-block"
        onClick={() =>
          void navigator.clipboard.writeText(url).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        <Icon name={copied ? "check" : "copy"} />
        {copied ? "Copied" : "Copy the link"}
      </button>
      {copied === false && <Failed text="The link was not copied. Select it above and copy it by hand." />}
      <div className="note">
        <Icon name="eye" />
        <span>
          <b>You see this link only now</b>
          Copy it before you close. If it is lost, make a new one; the old one then stops working.
        </span>
      </div>
      <ul className="card flex flex-col gap-3 p-4">
        <li className="fact">
          <Icon name="link" />
          It works once, until {day(link.expiresAt)}
        </li>
        {link.contact && (
          <li className="fact">
            <Icon name="chat" />
            <span className="min-w-0 break-words">Send it to {link.contact}, the contact from the application</span>
          </li>
        )}
        {link.recordWallet && (
          <>
            <li className="fact">
              <Icon name="wallet" />
              The payout wallet {short(link.recordWallet)} must sign too
            </li>
            <li className="fact">
              <Icon name="check" />
              {link.name} stays active, with the same share and page
            </li>
          </>
        )}
      </ul>
    </div>
  );
}

type Activation = {
  partnerId: string;
  name: string;
  kind: string | null;
  feeBps: number;
  slug: string | null;
  public: boolean;
  payoutAddress: string;
  acceptance: string;
  signedBy: { name: string; at: string; termsVersion: number };
  wallet: { state: "ok" | "failed" | "unanswered"; lines: string[]; url: string | null };
};

export function ActivateView({ partnerId, sign, adminToken, done, newLink }: { partnerId: string; sign: Sign; adminToken: string; done: (activated: boolean) => void; newLink: () => void }) {
  const [data, setData] = useState<Activation | null>(null);
  const [slug, setSlug] = useState("");
  const [visibility, setVisibility] = useState("public");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const r = await fetch(`/api/partners/${partnerId}/activation`, { headers: { "x-admin-token": adminToken }, cache: "no-store" }).catch(() => null);
    const d = r ? ((await r.json().catch(() => ({}))) as Activation & { error?: string }) : null;
    if (r?.ok && d) {
      setData(d);
      setSlug((s) => s || (d.slug ?? slugOf(d.name)));
      setVisibility(d.public ? "public" : "test");
    } else setError(d?.error ?? "The partner cannot be read just now. Nothing was changed.");
    setLoading(false);
  }, [partnerId, adminToken]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data) {
    return loading ? (
      <span className="skel h-[200px]" aria-busy="true" aria-label="Loading" />
    ) : (
      <div className="flex flex-col gap-3">
        <Failed text={error} />
        <button type="button" className="btn btn-secondary self-start" onClick={() => void load()}>
          <Icon name="refresh" />
          Try again
        </button>
      </div>
    );
  }

  const ok = data.wallet.state === "ok";
  const isPublic = visibility === "public";
  const kind = data.kind === "verifying" || data.kind === "introducing" ? KINDS[data.kind][0] : null;
  const mark = ok ? "check" : data.wallet.state === "failed" ? "x" : "clock";

  const activate = async () => {
    setBusy(true);
    setError("");
    try {
      await signAndSend(
        sign,
        { action: "partner_activate", partnerId, payoutAddress: data.payoutAddress, feeBps: data.feeBps, slug, public: isPublic, acceptance: data.acceptance },
        `/api/partners/${partnerId}/activation`,
        { slug, public: isPublic },
        adminToken,
      );
      done(true);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="walletbox">
        <PartnerLogo partner={{ name: data.name, logoPath: null }} />
        <div>
          <b>{data.name}</b>
          <span className="label">
            {kind ? `${kind}, ` : ""}
            {bpsToPercent(data.feeBps)} of each sale
          </span>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        <li className="fact">
          <Icon name="check" />
          {data.signedBy.name} signed the terms, version {data.signedBy.termsVersion}, {day(data.signedBy.at)}
        </li>
        {data.wallet.lines.map((line) => (
          <li className="fact" key={line}>
            <Icon name={mark} />
            {line}
          </li>
        ))}
      </ul>
      {data.wallet.url && (
        <a className="textlink self-start" href={data.wallet.url} target="_blank" rel="noopener noreferrer">
          <Icon name="out" />
          See the Safe on the explorer
        </a>
      )}
      <Address slug={slug} isPublic={isPublic} onChange={setSlug} />
      <Choice label="Who sees it" value={visibility} onChange={setVisibility} options={VISIBILITY} />
      <p className="hint !mt-0">
        <Icon name="lock" />
        <span>After this the address and this choice stay as they are.</span>
      </p>
      <ul className="card flex flex-col gap-3 p-4">
        <li className="fact">
          <Icon name={isPublic ? "eye" : "eyeoff"} />
          {isPublic ? "Its page opens to everyone" : "It gets no public page and no place in the filter"}
        </li>
        <li className="fact">
          <Icon name="users" />
          {isPublic ? "Creators can name it when they tokenize" : "Creators do not see it when they tokenize"}
        </li>
      </ul>
      <Failed text={error} />
      {data.wallet.state === "unanswered" && (
        <button type="button" className="btn btn-secondary btn-block" disabled={loading} onClick={() => void load()}>
          <Icon name={loading ? "spin" : "refresh"} />
          Check again
        </button>
      )}
      <button type="button" className="btn btn-primary btn-block" disabled={!ok || !!slugError(slug) || busy} onClick={() => void activate()}>
        <Icon name={busy ? "spin" : "sign"} />
        {busy ? "Confirm in your wallet…" : "Sign and activate"}
      </button>
      {data.wallet.state === "failed" && (
        <>
          <p className="hint !mt-0">Make a new link, so the partner can name another wallet.</p>
          <button type="button" className="btn btn-secondary btn-block" onClick={newLink}>
            <Icon name="link" />
            Make a new link
          </button>
        </>
      )}
      <button type="button" className="textlink self-center" onClick={() => done(false)}>
        Not yet
      </button>
    </div>
  );
}
