"use client";

import { useCallback, useEffect, useState } from "react";
import type { AreaLevel, AreaPoints, Badge, UnitTotal } from "@rb/impact-engine";
import type { Dated } from "./data";

export interface CreatorProgressData {
  wallet: string;
  points: AreaPoints;
  levels: AreaLevel[];
  nextUp: AreaLevel | null;
  badges: Dated<Badge>[];
  impactBadges: Dated<Badge>[];
  units: UnitTotal[];
  verifiedImpacts: number;
  buyers: number;
  updatedAt: string | null;
}

export function useCreatorProgress(wallet: string | undefined) {
  const [data, setData] = useState<CreatorProgressData | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!wallet) return;
    setError("");
    try {
      const r = await fetch(`/api/creator-progress?wallet=${encodeURIComponent(wallet)}`, { cache: "no-store" });
      if (!r.ok) throw new Error("Creator levels could not be read just now.");
      setData((await r.json()) as CreatorProgressData);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Creator levels could not be read just now.");
    }
  }, [wallet]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);
  return { data, error, reload: load };
}
