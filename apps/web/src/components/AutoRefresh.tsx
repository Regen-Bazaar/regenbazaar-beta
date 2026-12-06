"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Re-reads the server page every few seconds, a limited number of times (a wait state that ends by itself). */
export function AutoRefresh({ every = 5000, times = 24 }: { every?: number; times?: number }) {
  const router = useRouter();
  const [over, setOver] = useState(false);
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      router.refresh();
      if (n >= times) {
        clearInterval(id);
        setOver(true);
      }
    }, every);
    return () => clearInterval(id);
  }, [router, every, times]);
  return (
    <p className="text-label text-subtle" role="status">
      {over ? "Still not shown. Reload the page in a moment." : "Checking…"}
    </p>
  );
}
