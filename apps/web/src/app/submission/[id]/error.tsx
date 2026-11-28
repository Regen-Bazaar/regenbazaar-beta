"use client";

import Link from "next/link";
import { Icon } from "../../../components/ui/Icon";

export default function ImpactError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="page-wrap flex flex-col gap-5 py-4 lg:py-8">
      <Link href="/marketplace" className="backlink">
        <Icon name="back" />
        Marketplace
      </Link>
      <div className="card state mx-auto w-full max-w-xl" role="alert">
        <span className="medal medal-off">
          <Icon name="alert" />
        </span>
        <h2>This impact did not load</h2>
        <p>Nothing was bought and nothing was lost. It is a problem on our side or with the connection.</p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          <Icon name="refresh" />
          Try again
        </button>
      </div>
    </main>
  );
}
