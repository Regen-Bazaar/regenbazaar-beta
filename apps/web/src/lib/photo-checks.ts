// Plain comparisons for a creator's photo on the validator's screen: is the date inside the claimed period, how far is
// the place from the pin. Shown as marks; they never set a level.

/** Metres between two points (haversine). */
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Whether a photo's date falls in the period "YYYY-MM-DD" to "YYYY-MM-DD" (whole days, a day of slack on each side for
 * time zones). Null when the period is unknown or the date cannot be read.
 */
export function inPeriod(takenAt: string, period: { start?: string; end?: string }): boolean | null {
  const t = new Date(takenAt).getTime();
  const s = period.start ? Date.parse(`${period.start.slice(0, 10)}T00:00:00Z`) : NaN;
  const e = period.end ? Date.parse(`${period.end.slice(0, 10)}T23:59:59Z`) : s + 86_399_000;
  if (!Number.isFinite(t) || !Number.isFinite(s) || !Number.isFinite(e)) return null;
  const day = 86_400_000;
  return t >= s - day && t <= e + day;
}
