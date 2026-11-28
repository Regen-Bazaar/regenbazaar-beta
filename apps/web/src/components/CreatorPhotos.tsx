"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "./ui/Icon";

type Photo = { id: string; cover: boolean; hidden: boolean; hiddenBy: string | null; takenAt: string | null; lat: number | null; lon: number | null; device: string | null; type: string };

/**
 * Validator view of the photos a creator uploaded: every photo with the date, place and device read from the file,
 * the original as a download, and "Hide" (a hidden photo is never shown publicly). Renders nothing when there are none.
 */
export function CreatorPhotos({ submissionId }: { submissionId: string }) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetch(`/api/submissions/${submissionId}/photos`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("could not load the photos"))))
      .then((b: { photos?: Photo[] }) => setPhotos(Array.isArray(b.photos) ? b.photos : []))
      .catch((e: Error) => setError(e.message));
  }, [submissionId]);
  useEffect(load, [load]);

  async function setHidden(id: string, hidden: boolean) {
    setError(null);
    const r = await fetch(`/api/media/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden }) });
    if (!r.ok) setError("The photo was not changed. Try again.");
    load();
  }

  if (error && !photos) return <p className="errtxt mt-4">{error}</p>;
  if (!photos || photos.length === 0) return null;
  return (
    <section className="card mt-4 p-6" aria-labelledby="creator-photos-h">
      <h2 id="creator-photos-h" className="text-title">
        Photos from the creator, {photos.length}
      </h2>
      <p className="hint">
        <Icon name="lock" />
        <span>Not public before approval. After approval the smaller copies without camera data are shown, the first one as the cover. A hidden photo is never shown.</span>
      </p>
      {error && <p className="errtxt">{error}</p>}
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((p, i) => (
          <li key={p.id} className={p.hidden ? "opacity-60" : ""}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/media/${p.id}`} alt={`Photo ${i + 1} from the creator`} loading="lazy" className="aspect-[4/3] w-full rounded-xl bg-raised object-cover" />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {p.cover && <span className="mark">cover</span>}
              {p.hidden && <span className="mark mark-bad">hidden{p.hiddenBy ? ` by ${p.hiddenBy}` : ""}</span>}
              <span className={`mark ${p.takenAt ? "" : "mark-warn"}`}>{p.takenAt ? `taken ${new Date(p.takenAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}` : "no date in the file"}</span>
              <span className={`mark ${p.lat !== null ? "" : "mark-warn"}`}>{p.lat !== null && p.lon !== null ? `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` : "no place in the file"}</span>
              {p.device && <span className="mark">{p.device}</span>}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-4">
              <a href={`/api/media/${p.id}/original`} className="textlink">
                <Icon name="download" />
                Original file
              </a>
              <button type="button" className="textlink" onClick={() => void setHidden(p.id, !p.hidden)}>
                <Icon name={p.hidden ? "eye" : "eyeoff"} />
                {p.hidden ? "Show again" : "Hide"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
