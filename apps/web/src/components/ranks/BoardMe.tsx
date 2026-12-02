"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { stringToHex } from "viem";
import { createSiweMessage } from "viem/siwe";
import { fmtPoints, fmtPointsToGo, type AreaLevel, type ImpactDomain } from "@rb/impact-engine";
import { NONCE_TTL_MS } from "../../lib/validator-constants";
import { BOARD_STATEMENT, NAME_MAX, PUBLIC_LINE, nameProblem, tidyName } from "../../lib/board-constants";
import { AREA_CHIP } from "../../lib/impact-facts";
import { NO_WALLET_HINT } from "../../lib/wallet";
import type { BuyerBoardRow } from "../../lib/boards";
import { useConnectWallet } from "../useConnectWallet";
import { useMyImpact } from "../my-impact/MyImpact";
import { Icon } from "../ui/Icon";
import { Ring } from "../ui/Ring";
import { Sheet } from "../ui/Sheet";

export interface BoardMeData {
  joined: boolean;
  name?: string;
  key?: string;
  since?: string;
  places?: { area: ImpactDomain; place: number }[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/** The board profile of this browser (it signed before), or `joined: false`. */
export function useBoardMe() {
  const [me, setMe] = useState<BoardMeData | null>(null);
  const reload = useCallback(async () => {
    try {
      const r = await fetch("/api/board/me", { cache: "no-store" });
      setMe(r.ok ? ((await r.json()) as BoardMeData) : { joined: false });
    } catch {
      setMe({ joined: false });
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { me, reload };
}

/** One signature: nothing goes on-chain. With a name the wallet joins; without, a wallet already listed gets its session back. */
function useBoardSign() {
  const { address, chainId, connector } = useAccount();
  return useCallback(
    async (name?: string): Promise<{ status: number; data: BoardMeData & { error?: string } }> => {
      if (!address || !connector) throw new Error("Connect your wallet first.");
      const n = await fetch("/api/board/nonce", { method: "POST" });
      if (!n.ok) throw new Error(n.status === 429 ? "Too many attempts. Try again later." : "Signing could not start. Try again.");
      const { nonce } = (await n.json()) as { nonce: string };
      const now = new Date();
      const message = createSiweMessage({
        address,
        chainId: chainId ?? 1,
        domain: window.location.host,
        nonce,
        uri: window.location.origin,
        version: "1",
        statement: BOARD_STATEMENT,
        issuedAt: now,
        expirationTime: new Date(now.getTime() + NONCE_TTL_MS),
      });
      const provider = (await connector.getProvider()) as { request(args: { method: string; params: unknown[] }): Promise<unknown> };
      const signature = (await provider.request({ method: "personal_sign", params: [stringToHex(message), address] })) as string;
      const res = await fetch("/api/board/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature, name }) });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as BoardMeData & { error?: string } };
    },
    [address, chainId, connector],
  );
}

const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : "Something went wrong. Try again.";
  return /user (rejected|denied)/i.test(m) ? "You closed the request in your wallet. Nothing was signed." : m.split("\n")[0].slice(0, 200);
};

function NameField({ value, onChange, state }: { value: string; onChange: (v: string) => void; state: { free: boolean | null; problem: string | null } }) {
  return (
    <div>
      <label className="field-label" htmlFor="board-name">
        Name shown on the board
      </label>
      <input
        id="board-name"
        className="field"
        value={value}
        maxLength={NAME_MAX}
        autoComplete="nickname"
        aria-invalid={state.problem ? true : undefined}
        aria-describedby="board-name-state"
        onChange={(e) => onChange(e.target.value)}
      />
      <p id="board-name-state" className={state.problem ? "errtxt" : "hint mt-1.5"} role="status">
        {state.problem ? (
          state.problem
        ) : state.free ? (
          <>
            <Icon name="check" />
            This name is free.
          </>
        ) : (
          <>3 to {NAME_MAX} characters. No wallet address is shown with it.</>
        )}
      </p>
    </div>
  );
}

/** Checks a typed name a moment after the last key. */
function useNameCheck(name: string, current?: string) {
  const [state, setState] = useState<{ free: boolean | null; problem: string | null }>({ free: null, problem: null });
  useEffect(() => {
    const shown = tidyName(name);
    if (!shown || shown === current) return setState({ free: null, problem: null });
    const local = shown.length >= 3 ? nameProblem(shown) : null;
    if (local) return setState({ free: false, problem: local });
    if (shown.length < 3) return setState({ free: null, problem: null });
    setState({ free: null, problem: null });
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/board/name?name=${encodeURIComponent(shown)}`, { cache: "no-store" });
        if (!r.ok) return;
        const d = (await r.json()) as { free: boolean; problem: string | null };
        setState({ free: d.free, problem: d.problem });
      } catch {}
    }, 350);
    return () => clearTimeout(t);
  }, [name, current]);
  return state;
}

export function JoinSheet({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { isConnected } = useAccount();
  const { connectAny, isPending } = useConnectWallet();
  const sign = useBoardSign();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = useNameCheck(name);
  const ready = tidyName(name).length >= 3 && !state.problem;

  const run = async (withName: boolean) => {
    setBusy(true);
    setError("");
    try {
      const { status, data } = await sign(withName ? tidyName(name) : undefined);
      if (status === 200 && data.joined) return onDone();
      if (status === 200) setError("This wallet is not on the boards yet. Choose a name and join.");
      else setError(data.error ?? "Joining failed. Try again.");
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Join the buyers board">
      <NameField value={name} onChange={setName} state={state} />
      <div className="card px-4 py-1">
        <p className="border-b border-line py-2 text-label text-subtle">Becomes public</p>
        {(
          [
            ["trophy", "Your levels and points in each area"],
            ["seal", "Your badges and streak"],
            ["grid", "Your collection"],
          ] as const
        ).map(([icon, text]) => (
          <div key={text} className="kv">
            <Icon name={icon} />
            <span>{text}</span>
            <Icon name="eye" className="text-subtle" />
          </div>
        ))}
      </div>
      <p className="hint">
        <Icon name="link" />
        {PUBLIC_LINE}
      </p>
      {error && (
        <p className="note note-bad" role="alert">
          <Icon name="alert" />
          <span>{error}</span>
        </p>
      )}
      {isConnected ? (
        <button type="button" className="btn btn-primary btn-block" disabled={!ready || busy} onClick={() => void run(true)}>
          <Icon name="sign" />
          {busy ? "Confirm in your wallet…" : "Sign with my wallet and join"}
        </button>
      ) : (
        <button type="button" className="btn btn-primary btn-block" disabled={isPending} onClick={() => connectAny() || setError(NO_WALLET_HINT)}>
          <Icon name="wallet" />
          {isPending ? "Confirm in your wallet…" : "Connect wallet"}
        </button>
      )}
      <p className="hint justify-center">
        <Icon name="wallet" />
        Signing is free and moves no tokens.
      </p>
      {isConnected && (
        <button type="button" className="textlink self-center" disabled={busy} onClick={() => void run(false)}>
          <Icon name="user" />
          Already on the board? Sign to manage it
        </button>
      )}
    </Sheet>
  );
}

export function ManageSheet({ open, onClose, me, area, onChanged }: { open: boolean; onClose: () => void; me: BoardMeData; area: ImpactDomain; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(me.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState(false);
  const state = useNameCheck(editing ? name : "", me.name);
  useEffect(() => {
    if (open) {
      setEditing(false);
      setSure(false);
      setError("");
      setName(me.name ?? "");
    }
  }, [open, me.name]);

  const place = me.places?.find((p) => p.area === area);
  const call = async (method: "PATCH" | "DELETE", body?: unknown) => {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/board/me", { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) return setError(d.error ?? "It did not work. Try again.");
      setEditing(false);
      onChanged();
      if (method === "DELETE") onClose();
    } catch {
      setError("It did not work. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="You are on the buyers board">
      <div className="card person">
        <span className="face !bg-raised !text-fg" aria-hidden="true">
          {(me.name ?? "?").charAt(0).toUpperCase()}
        </span>
        <div>
          <b>{me.name}</b>
          <span className="label">
            {place ? `${ordinal(place.place)} in ${AREA_CHIP[area]}, ` : ""}on the board{me.since ? ` since ${day(me.since)}` : ""}
          </span>
        </div>
        <button type="button" className="iconbtn" aria-label="Change my name" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
          <Icon name="edit" />
        </button>
      </div>
      {editing && (
        <>
          <NameField value={name} onChange={setName} state={state} />
          <button type="button" className="btn btn-primary btn-block" disabled={busy || !!state.problem || tidyName(name).length < 3 || tidyName(name) === me.name} onClick={() => void call("PATCH", { name: tidyName(name) })}>
            {busy ? "Saving…" : "Save the name"}
          </button>
        </>
      )}
      <div>
        <Link href={`/buyer/${encodeURIComponent(me.key ?? "")}`} className="opt opt-flat">
          <Icon name="eye" />
          <b className="!font-normal">See my public profile</b>
          <Icon name="chev" />
        </Link>
        <button
          type="button"
          className="opt opt-flat"
          onClick={async () => {
            const url = new URL(`/buyer/${encodeURIComponent(me.key ?? "")}`, window.location.origin).href;
            try {
              if (typeof navigator.share === "function") return await navigator.share({ title: `${me.name} on Regen Bazaar`, url });
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {}
          }}
        >
          <Icon name={copied ? "check" : "share"} />
          <b className="!font-normal" aria-live="polite">
            {copied ? "Link copied" : "Share my profile"}
          </b>
          <Icon name="chev" />
        </button>
      </div>
      {error && (
        <p className="note note-bad" role="alert">
          <Icon name="alert" />
          <span>{error}</span>
        </p>
      )}
      <button type="button" className="btn btn-secondary btn-danger btn-block" disabled={busy} onClick={() => (sure ? void call("DELETE") : setSure(true))}>
        {sure ? "Yes, leave the board" : "Leave the board"}
      </button>
      <p className="hint">
        <Icon name="eyeoff" />
        Leaving hides your profile and your place at once. Your levels and badges stay with you.
      </p>
    </Sheet>
  );
}

function ownLine(level: AreaLevel | undefined, area: ImpactDomain) {
  if (!level || level.level === 0) return null;
  return `Your ${AREA_CHIP[area]} level is ${level.name}, ${fmtPoints(level.points)} points.`;
}

/** Beside the creators board: the visitor's own place on the buyers side, or the way to join. */
export function BoardCard({ area }: { area: ImpactDomain }) {
  const router = useRouter();
  const { address, isConnected } = useAccount();
  const { me, reload } = useBoardMe();
  const { data } = useMyImpact(isConnected ? address : undefined);
  const [sheet, setSheet] = useState<"join" | "manage" | null>(null);
  if (!me) return <div className="card skel h-[150px]" aria-hidden="true" />;
  const level = data?.levels.find((l) => l.area === area);
  const done = () => {
    setSheet(null);
    void reload();
    router.refresh();
  };
  if (me.joined) {
    const place = me.places?.find((p) => p.area === area);
    return (
      <div className="card rk-card">
        <span className="medal">
          <Icon name="user" />
        </span>
        <div>
          <b>You are on the buyers board as {me.name}</b>
          <span>{place ? `${ordinal(place.place)} in ${AREA_CHIP[area]}.` : `No points in ${AREA_CHIP[area]} yet.`}</span>
        </div>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => setSheet("manage")}>
          Change my name or leave
        </button>
        <ManageSheet open={sheet === "manage"} onClose={() => setSheet(null)} me={me} area={area} onChanged={done} />
      </div>
    );
  }
  return (
    <div className="card rk-card">
      <span className="medal medal-off">
        <Icon name="user" />
      </span>
      <div>
        <b>You are not on the buyers board</b>
        <span>{ownLine(level, area) ?? "Buyers appear only if they choose to."} Joining shows a name you choose.</span>
      </div>
      <button type="button" className="btn btn-secondary btn-block" onClick={() => setSheet("join")}>
        Join the buyers board
      </button>
      <JoinSheet open={sheet === "join"} onClose={() => setSheet(null)} onDone={done} />
    </div>
  );
}

/** The buyers board of one area. Rows come from the server and hold names only; "You" is marked in this browser. */
export function BuyersBoard({ area, rows }: { area: ImpactDomain; rows: BuyerBoardRow[] }) {
  const router = useRouter();
  const { address, isConnected } = useAccount();
  const { me, reload } = useBoardMe();
  const { data } = useMyImpact(isConnected ? address : undefined);
  const [sheet, setSheet] = useState<"join" | "manage" | null>(null);
  const name = AREA_CHIP[area];
  const level = data?.levels.find((l) => l.area === area);
  const done = () => {
    setSheet(null);
    void reload();
    router.refresh();
  };
  const sheets = (
    <>
      <JoinSheet open={sheet === "join"} onClose={() => setSheet(null)} onDone={done} />
      {me?.joined && <ManageSheet open={sheet === "manage"} onClose={() => setSheet(null)} me={me} area={area} onChanged={done} />}
    </>
  );

  if (rows.length === 0) {
    return (
      <div className="card state w-full max-w-xl">
        <span className="medal medal-off">
          <Icon name="user" />
        </span>
        <h2>No buyers on the {name} board yet</h2>
        <p>
          Buyers appear only if they choose to.
          {level && level.level > 0 ? ` You own impact in ${name}: ${fmtPoints(level.points)} points, level ${level.name}.` : ""}
          {me?.joined ? ` You are listed as ${me.name}; your place appears with your first ${name} edition.` : ""}
        </p>
        {me?.joined ? (
          <button type="button" className="btn btn-secondary" onClick={() => setSheet("manage")}>
            Change my name or leave
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-primary" onClick={() => setSheet("join")}>
              Join the buyers board
            </button>
            <p className="!text-label text-subtle">You choose the name shown. You can leave any time.</p>
          </>
        )}
        {sheets}
      </div>
    );
  }

  return (
    <>
      <p className="text-label text-subtle">
        {name}, buyers who chose to be listed. Points come from impact owned or retired in this area. The ring shows the level and fills on the way to the
        next one.
      </p>
      <ol className="card rk-list">
        {rows.map((r, i) => {
          const mine = me?.joined && me.key === r.key;
          return (
            <li key={r.key}>
              <Link href={`/buyer/${encodeURIComponent(r.key)}`} className={`rk-row ${mine ? "rk-me" : ""}`}>
                <span className="rk-pos">{i < 3 ? <span className="rk-top">{i + 1}</span> : i + 1}</span>
                <span className="rk-face" aria-hidden="true">
                  {r.name.charAt(0).toUpperCase()}
                </span>
                <span className="min-w-0">
                  <b>{mine ? "You" : r.name}</b>
                  <span className="rk-meta">
                    {r.level.name}, {r.trwi} tRWI
                  </span>
                  {r.level.toNext !== null && r.level.nextLevel !== null && (
                    <span className="rk-meta">
                      {fmtPointsToGo(r.level.toNext)} points to level {r.level.nextLevel}
                    </span>
                  )}
                </span>
                <span className="rk-pts">
                  {fmtPoints(r.points)}
                  <span>points</span>
                </span>
                <Ring value={r.level.progress} level={r.level.level} label={`${name} level ${r.level.level}, ${r.level.name}`} />
              </Link>
            </li>
          );
        })}
      </ol>
      {me?.joined ? (
        <button type="button" className="textlink self-start" onClick={() => setSheet("manage")}>
          <Icon name="user" />
          Change my name or leave the board
        </button>
      ) : (
        me && (
          <div className="card rk-card max-w-[880px]">
            <span className="medal medal-off">
              <Icon name="user" />
            </span>
            <div>
              <b>You are not on the buyers board</b>
              <span>{ownLine(level, area) ?? "Buyers appear only if they choose to."} Joining shows a name you choose.</span>
            </div>
            <button type="button" className="btn btn-secondary btn-block" onClick={() => setSheet("join")}>
              Join the buyers board
            </button>
          </div>
        )
      )}
      {sheets}
    </>
  );
}
