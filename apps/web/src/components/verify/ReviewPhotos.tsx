"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "../ui/Icon";
import { distanceM, inPeriod } from "../../lib/photo-checks";

type Photo = { id: string; cover: boolean; hidden: boolean; hiddenBy: string | null; takenAt: string | null; lat: number | null; lon: number | null; device: string | null; type: string };

/**
 * Photos the creator uploaded (phase 4 endpoints): date, place and device read from the file, whether the date is in
 * the claimed period and how far the place is from the pin, the original as a download, and Hide / Show again.
 */
export function ReviewPhotos({
  submissionId,
  period,
  pin,
  onCount,
}: {
  submissionId: string;
  period: { start?: string; end?: string };
  pin: { lat: number; lon: number } | null;
  onCount?: (n: number | null) => void;
}) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    fetch(`/api/submissions/${submissionId}/photos`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("The photos could not be loaded. Reload the page."))))
      .then((b: { photos?: Photo[] }) => setPhotos(Array.isArray(b.photos) ? b.photos : []))
      .catch((e: Error) => setError(e.message));
  }, [submissionId]);
  useEffect(load, [load]);
  useEffect(() => onCount?.(photos ? photos.length : null), [photos, onCount]);

  async function setHidden(id: string, hidden: boolean) {
    setError(null);
    const r = await fetch(`/api/media/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden }) }).catch(() => null);
    if (!r?.ok) setError("The photo was not changed. Try again.");
    load();
  }

  if (error && !photos) return <p className="errtxt">{error}</p>;
  if (!photos) return <div className="skel h-40 w-full rounded-2xl" aria-label="Loading photos" />;
  if (photos.length === 0)
    return (
      <div className="note">
        <Icon name="camera" />
        <div>
          <b>No photos attached</b>
          The impact creator uploaded no photo. Dated and placed photos are the usual ground for level 2.
        </div>
      </div>
    );
  const hiddenCount = photos.filter((p) => p.hidden).length;
  return (
    <div className="flex flex-col gap-3">
      <p className="vf-sub !mt-0">
        {photos.length} original{photos.length === 1 ? "" : "s"}
        {hiddenCount ? `, ${hiddenCount} hidden` : ""}. The impact creator confirmed the right to publish.
      </p>
      {error && <p className="errtxt">{error}</p>}
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {photos.map((p, i) => {
          const when = p.takenAt ? inPeriod(p.takenAt, period) : null;
          const far = p.lat !== null && p.lon !== null && pin ? distanceM({ lat: p.lat, lon: p.lon }, pin) : null;
          return (
            <li key={p.id} className="flex flex-col gap-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/media/${p.id}`}
                alt={`Photo ${i + 1} from the impact creator`}
                loading="lazy"
                className={`aspect-[4/3] w-full rounded-xl bg-raised object-cover ${p.cover ? "outline outline-2 outline-offset-2 outline-[var(--rb-primary)]" : ""} ${p.hidden ? "opacity-40" : ""}`}
              />
              <div className="text-[0.9375rem]">
                {p.takenAt ? new Date(p.takenAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "No date in the file"}
                {p.cover ? <span className="text-subtle">, cover</span> : null}
              </div>
              <div className="vf-marks !mt-0">
                {when === true && (
                  <span className="mark">
                    <Icon name="check" />
                    in the period
                  </span>
                )}
                {when === false && (
                  <span className="mark mark-warn">
                    <Icon name="alert" />
                    outside the period
                  </span>
                )}
                {!p.takenAt && (
                  <span className="mark mark-warn">
                    <Icon name="alert" />
                    no date in the file
                  </span>
                )}
                {far !== null ? (
                  <span className={`mark ${far <= 2000 ? "" : "mark-warn"}`}>
                    <Icon name={far <= 2000 ? "check" : "alert"} />
                    {far < 1000 ? `${Math.round(far / 10) * 10} m` : `${(far / 1000).toFixed(1)} km`} from the pin
                  </span>
                ) : p.lat === null ? (
                  <span className="mark mark-warn">
                    <Icon name="alert" />
                    no place in the file
                  </span>
                ) : (
                  <span className="mark mark-warn">
                    {p.lat?.toFixed(4)}, {p.lon?.toFixed(4)}, no pin to compare
                  </span>
                )}
                {p.device && <span className="mark mark-warn">{p.device}</span>}
                {p.hidden && (
                  <span className="mark mark-bad">
                    <Icon name="eyeoff" />
                    hidden{p.hiddenBy ? ` by ${p.hiddenBy}` : ""}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-4">
                <a href={`/api/media/${p.id}/original`} className="textlink">
                  <Icon name="download" />
                  Original file
                </a>
                <button type="button" className="textlink" onClick={() => void setHidden(p.id, !p.hidden)}>
                  <Icon name={p.hidden ? "eye" : "eyeoff"} />
                  {p.hidden ? "Show again" : "Hide from the public"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="hint">
        <Icon name="lock" />
        <span>Originals stay private. The public copy is smaller and carries no camera data. Nothing is public before your decision; a hidden photo is never shown.</span>
      </p>
    </div>
  );
}
