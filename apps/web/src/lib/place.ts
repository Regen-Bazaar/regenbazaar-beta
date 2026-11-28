// Where the work was done, as public pages may show it. Exact coordinates stay with validators: a public page
// and the public API get the place rounded to two decimals, which is about one kilometre.

export interface PublicPlace {
  lat: number;
  lon: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Rounded place from a stored location, or null when there is none or it is not on the globe. */
export function publicPlace(location: unknown): PublicPlace | null {
  const l = location as { lat?: unknown; lon?: unknown } | null;
  const lat = typeof l?.lat === "number" ? l.lat : NaN;
  const lon = typeof l?.lon === "number" ? l.lon : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: round2(lat), lon: round2(lon) };
}

/** A stored location with its coordinates rounded and every other field kept (ecosystem, layers). */
export function publicLocation<T>(location: T): T {
  const p = publicPlace(location);
  if (!p || typeof location !== "object" || location === null) return location;
  return { ...location, lat: p.lat, lon: p.lon };
}
