"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Icon } from "./Icon";

// MapLibre with OpenStreetMap data from OpenFreeMap (free public host, no key). The worker is served by this site.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const WORKER_URL = "/vendor/maplibre-gl-worker.mjs?v=6.16.0";
const GREEN = "#3f6c3b";

type Position = { lat: number; lon: number };

/** A ring of points `radiusM` metres around a place, as a GeoJSON polygon. */
function circle(center: Position, radiusM: number) {
  const ring: [number, number][] = [];
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.max(0.01, Math.cos((center.lat * Math.PI) / 180)));
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    ring.push([center.lon + dLon * Math.cos(a), center.lat + dLat * Math.sin(a)]);
  }
  return { type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [ring] } };
}

/**
 * One map for the product.
 * - `mode="area"`: a dashed circle around a place that was already rounded for public pages (lib/place.ts).
 * - `mode="pin"`: an exact pin (validator screens). With `onPick` the pin can be dragged or set by a tap, and
 *   each move is reported (tokenize: the pin replaces typed coordinates). `center` may be null until a pin exists.
 * If the map cannot start (host down, no WebGL), `fallback` is shown instead and the page keeps working.
 */
export function PlaceMap({
  center,
  mode = "area",
  radiusM = 1000,
  zoom,
  caption,
  onPick,
  fallback,
  className = "h-[190px] lg:h-[230px]",
  label = "Map of the place",
}: {
  center: Position | null;
  mode?: "area" | "pin";
  radiusM?: number;
  zoom?: number;
  caption?: string;
  onPick?: (p: Position) => void;
  fallback?: React.ReactNode;
  className?: string;
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const [failed, setFailed] = useState(false);
  const lat = center?.lat ?? null;
  const lon = center?.lon ?? null;
  const at = useRef<Position | null>(null);
  at.current = lat !== null && lon !== null ? { lat, lon } : null;
  // Moves the pin (or the circle) to a place; set once the map exists.
  const show = useRef<((p: Position) => void) | null>(null);

  useEffect(() => {
    let dead = false;
    let created: MapLibreMap | null = null;
    (async () => {
      try {
        const ml = await import("maplibre-gl");
        if (dead || !box.current) return;
        ml.setWorkerUrl(WORKER_URL);
        const start = at.current;
        const m = new ml.Map({
          container: box.current,
          style: STYLE_URL,
          center: start ? [start.lon, start.lat] : [100.5, 13.7],
          zoom: zoom ?? (start ? (mode === "area" ? 12.2 : 14) : 4),
          attributionControl: { compact: true },
          // One finger scrolls the page; two fingers (or Ctrl and the wheel) move the map.
          cooperativeGestures: true,
          dragRotate: false,
          pitchWithRotate: false,
          maxZoom: mode === "area" ? 14 : 18,
        });
        created = m;
        map.current = m;
        // `compact: true` opens the credit on start; closed, it is one 44px button and the "i" opens it (the credit
        // stays one tap away, as the licences ask).
        const shut = () => {
          const credit = box.current?.querySelector(".maplibregl-ctrl-attrib");
          credit?.removeAttribute("open");
          credit?.classList.remove("maplibregl-compact-show");
        };
        shut();
        m.once("load", shut);
        m.touchZoomRotate.disableRotation();
        m.addControl(new ml.NavigationControl({ showCompass: false }), "top-right");
        // Without the style there is no map at all: show the fallback. Later tile errors are left to the map.
        let ready = false;
        m.on("load", () => {
          ready = true;
          if (mode === "area" && start) {
            m.addSource("place", { type: "geojson", data: circle(start, radiusM) });
            m.addLayer({ id: "place-fill", type: "fill", source: "place", paint: { "fill-color": GREEN, "fill-opacity": 0.18 } });
            m.addLayer({ id: "place-line", type: "line", source: "place", paint: { "line-color": GREEN, "line-width": 2, "line-dasharray": [2.5, 2] } });
          }
        });
        m.on("error", () => {
          if (!ready && !dead) setFailed(true);
        });
        if (mode === "area") {
          show.current = (p) => {
            const src = m.getSource("place") as { setData?: (d: unknown) => void } | undefined;
            src?.setData?.(circle(p, radiusM));
            m.jumpTo({ center: [p.lon, p.lat] });
          };
        }
        if (mode === "pin") {
          const place = (p: Position, tell: boolean) => {
            if (!marker.current) {
              marker.current = new ml.Marker({ color: GREEN, draggable: !!pick.current }).setLngLat([p.lon, p.lat]).addTo(m);
              marker.current.on("dragend", () => {
                const at = marker.current?.getLngLat();
                if (at) pick.current?.({ lat: at.lat, lon: at.lng });
              });
            } else marker.current.setLngLat([p.lon, p.lat]);
            if (tell) pick.current?.(p);
          };
          if (start) place(start, false);
          show.current = (p) => place(p, false);
          m.on("click", (e) => {
            if (pick.current) place({ lat: e.lngLat.lat, lon: e.lngLat.lng }, true);
          });
        }
      } catch {
        if (!dead) setFailed(true);
      }
    })();
    return () => {
      dead = true;
      marker.current = null;
      map.current = null;
      show.current = null;
      created?.remove();
    };
    // Built once; the place and `onPick` are read through refs, and a later place only moves the pin.
  }, [mode, radiusM, zoom]);

  useEffect(() => {
    if (lat !== null && lon !== null) show.current?.({ lat, lon });
  }, [lat, lon]);

  if (failed) return fallback ? <>{fallback}</> : null;
  return (
    <div className={`placemap ${className}`}>
      <div ref={box} className="h-full w-full" role="application" aria-label={label} />
      {caption && (
        <span className="placemap-cap">
          <Icon name={mode === "area" ? "eye" : "pin"} />
          {caption}
        </span>
      )}
    </div>
  );
}
