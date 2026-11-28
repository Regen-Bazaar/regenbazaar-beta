"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "../ui/Icon";
import { Sheet } from "../ui/Sheet";
import { PHOTO_LIMITS, PHOTO_TEXT, sniffPhotoType, type PhotoRef } from "../../lib/media-limits";
import { Hint, Kv } from "./parts";

type Pending = { key: number; name: string; file: File; progress: number; error?: string; fatal?: boolean };

const photoUrl = (id: string, holding: string) => `/api/media/${id}?h=${encodeURIComponent(holding)}`;

function takenText(iso?: string): string {
  if (!iso) return "no date in the file";
  const d = new Date(iso);
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function upload(file: File, holding: string, onProgress: (share: number) => void): Promise<PhotoRef> {
  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.append("holding", holding);
    body.append("file", file, "photo");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onerror = () => reject(Object.assign(new Error("the connection dropped"), { fatal: false }));
    xhr.onload = () => {
      const b = (xhr.response ?? {}) as { id?: unknown; takenAt?: unknown; hasPlace?: unknown; error?: unknown; reason?: unknown };
      if (xhr.status === 201 && typeof b.id === "string") {
        resolve({ id: b.id, name: file.name.slice(0, 120), takenAt: typeof b.takenAt === "string" ? b.takenAt : undefined, hasPlace: b.hasPlace === true });
      } else {
        // A refusal for what the file is cannot be fixed by sending it again; a server hiccup can.
        const fatal = ["too_large", "wrong_type", "too_many", "unreadable", "storage_full"].includes(String(b.reason));
        reject(Object.assign(new Error(typeof b.error === "string" ? b.error : "our server did not answer"), { fatal }));
      }
    };
    xhr.send(body);
  });
}

/** Photos of a draft: add, see progress and failures, choose the cover, order, remove, confirm the right to publish. */
export function Photos({
  holding,
  photos,
  consent,
  consentError,
  change,
  onConsent,
}: {
  holding: string;
  photos: PhotoRef[];
  consent: boolean;
  consentError?: string;
  change: (fn: (cur: PhotoRef[]) => PhotoRef[]) => void;
  onConsent: (v: boolean) => void;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [refused, setRefused] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const seq = useRef(0);
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const count = photos.length + pending.filter((p) => !p.error).length;

  // One file is sent at a time, in the order chosen.
  useEffect(() => {
    if (busy.current) return;
    const next = pending.find((p) => !p.error && p.progress < 1);
    if (!next) return;
    busy.current = true;
    upload(next.file, holding, (share) => setPending((ps) => ps.map((p) => (p.key === next.key ? { ...p, progress: Math.min(share, 0.99) } : p))))
      .then((ref) => {
        change((cur) => (cur.some((x) => x.id === ref.id) || cur.length >= PHOTO_LIMITS.maxPhotos ? cur : [...cur, ref]));
        setPending((ps) => ps.filter((p) => p.key !== next.key));
      })
      .catch((e: Error & { fatal?: boolean }) => setPending((ps) => ps.map((p) => (p.key === next.key ? { ...p, error: e.message, fatal: e.fatal } : p))))
      .finally(() => {
        busy.current = false;
        setPending((ps) => [...ps]); // look for the next file
      });
  }, [pending, holding, change]);

  async function add(files: FileList | null) {
    if (!files) return;
    const notes: string[] = [];
    const ok: Pending[] = [];
    let room = PHOTO_LIMITS.maxPhotos - count;
    for (const file of Array.from(files)) {
      const name = `“${file.name.slice(0, 60)}”`;
      if (file.size > PHOTO_LIMITS.maxBytes) notes.push(`${name} was not added: ${PHOTO_TEXT.tooLarge}.`);
      else if (!sniffPhotoType(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) notes.push(`${name} was not added: ${PHOTO_TEXT.wrongType}.`);
      else if (room <= 0) notes.push(`${name} was not added: ${PHOTO_TEXT.tooMany}.`);
      else {
        room -= 1;
        ok.push({ key: ++seq.current, name: file.name, file, progress: 0 });
      }
    }
    setRefused(notes);
    if (ok.length) setPending((ps) => [...ps, ...ok]);
    if (input.current) input.current.value = "";
  }

  function remove(id: string) {
    change((cur) => cur.filter((p) => p.id !== id));
    setOpen(null);
    // The file leaves our server too; if this request is lost, the holding area is emptied after 7 days anyway.
    void fetch(`/api/media/${id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ holding }) }).catch(() => undefined);
  }
  const move = (id: string, by: number) =>
    change((cur) => {
      const i = cur.findIndex((p) => p.id === id);
      const j = i + by;
      if (i < 0 || j < 0 || j >= cur.length) return cur;
      const next = [...cur];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const makeCover = (id: string) => change((cur) => [...cur.filter((p) => p.id === id), ...cur.filter((p) => p.id !== id)]);

  const shown = open ? photos.findIndex((p) => p.id === open) : -1;
  const one = shown >= 0 ? photos[shown] : null;
  const anyDatedAndPlaced = photos.some((p) => p.takenAt && p.hasPlace);

  return (
    <div className="tk-fld" style={{ gap: 8 }}>
      <span className="field-label" style={{ marginBottom: 0 }}>
        Photos, {photos.length} of {PHOTO_LIMITS.maxPhotos}
      </span>
      <ul className="tk-phgrid">
        {photos.map((p, i) => (
          <li key={p.id}>
            <button type="button" className={`tk-photo ${i === 0 ? "cover" : ""}`} onClick={() => setOpen(p.id)} aria-label={`Photo ${i + 1} of ${photos.length}${i === 0 ? ", the cover" : ""}: open`}>
              {/* The creator's own photo from the holding area; a plain img, because the address carries the draft's number. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.id, holding)} alt="" loading="lazy" />
              {i === 0 && <b>cover</b>}
            </button>
          </li>
        ))}
        {pending.map((p) => (
          <li key={p.key}>
            {p.error ? (
              <div className="tk-photo bad" role="alert">
                {!p.fatal && (
                  <button type="button" onClick={() => setPending((ps) => ps.map((x) => (x.key === p.key ? { ...x, error: undefined, progress: 0 } : x)))}>
                    <Icon name="refresh" />
                    Retry
                  </button>
                )}
                <button type="button" onClick={() => setPending((ps) => ps.filter((x) => x.key !== p.key))} aria-label={`Remove ${p.name} from the list`}>
                  <Icon name="x" />
                  {p.fatal ? "Remove" : ""}
                </button>
              </div>
            ) : (
              <div className="tk-photo" role="status" aria-label={`${p.name}: sending, ${Math.round(p.progress * 100)}%`}>
                <span>{p.progress >= 0.99 ? "reading" : `${Math.round(p.progress * 100)}%`}</span>
                <div className="bar">
                  <i style={{ width: `${Math.round(p.progress * 100)}%` }} />
                </div>
              </div>
            )}
          </li>
        ))}
        {count < PHOTO_LIMITS.maxPhotos && (
          <li>
            <label className="tk-photo add">
              <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple className="sr-only" onChange={(e) => void add(e.target.files)} />
              <Icon name="plus" />
              Photo
            </label>
          </li>
        )}
      </ul>
      {pending
        .filter((p) => p.error)
        .map((p) => (
          <p key={p.key} className="errtxt" role="alert">
            <Icon name="alert" />
            <span>
              “{p.name.slice(0, 60)}” did not upload: {p.error}.{p.fatal ? "" : " Tap Retry."}
            </span>
          </p>
        ))}
      {refused.map((t) => (
        <p key={t} className="errtxt" role="alert">
          <Icon name="alert" />
          <span>{t}</span>
        </p>
      ))}
      {photos.length > 0 && !anyDatedAndPlaced && (
        <Hint icon="alert">None of the photos has both a date and a place inside it. A photo with both lifts the expected level to 2.</Hint>
      )}
      <Hint icon="image">
        {PHOTO_TEXT.rule} We read the date and place from each photo{photos.length > 1 ? "; tap one to make it the cover, move or remove it" : ""}.
      </Hint>
      {photos.length > 0 && (
        <>
          <button type="button" className="tk-consent" role="checkbox" aria-checked={consent} onClick={() => onConsent(!consent)}>
            <i>
              <Icon name="check" />
            </i>
            <span>
              I may publish these photos, and the people shown agreed.
              <span className="tk-label">Nothing is public before a validator approves the impact.</span>
            </span>
          </button>
          {consentError && (
            <p className="errtxt" role="alert">
              <Icon name="alert" />
              <span>{consentError}</span>
            </p>
          )}
        </>
      )}
      <Sheet open={one !== null} onClose={() => setOpen(null)} title={one ? `Photo ${shown + 1} of ${photos.length}` : "Photo"}>
        {one && (
          <div className="tk-side" style={{ gap: 12 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoUrl(one.id, holding)} alt="" className="tk-photo-large" />
            <div className="card tk-links">
              <span className="tk-label block pt-2">Read from the photo</span>
              <Kv icon="calendar" label="Taken" value={takenText(one.takenAt)} />
              <Kv icon="pin" label="Place" value={one.hasPlace ? "in the file" : "none in the file"} />
            </div>
            {shown > 0 && (
              <button type="button" className="btn btn-primary btn-block" onClick={() => makeCover(one.id)}>
                <Icon name="star" />
                Make it the cover
              </button>
            )}
            <div className="tk-two">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => move(one.id, -1)} disabled={shown === 0}>
                <Icon name="back" />
                Move up
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => move(one.id, 1)} disabled={shown === photos.length - 1}>
                Move down
                <Icon name="chev" />
              </button>
            </div>
            <button type="button" className="textlink self-center" style={{ color: "var(--rb-danger)" }} onClick={() => remove(one.id)}>
              <Icon name="trash" />
              Remove this photo
            </button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
