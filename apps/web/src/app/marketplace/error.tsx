"use client";

import { Icon } from "../../components/ui/Icon";

export default function MarketplaceError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="page-wrap flex flex-col gap-5 py-5 lg:gap-8 lg:py-10">
      <h1 className="text-[1.875rem] lg:text-[clamp(2.5rem,4vw,3.5rem)]">Marketplace</h1>
      <div className="card state mx-auto w-full max-w-xl" role="alert">
        <span className="medal medal-off">
          <Icon name="alert" />
        </span>
        <h2>The list did not load</h2>
        <p>Nothing was lost. It is a problem on our side or with the connection.</p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          <Icon name="refresh" />
          Try again
        </button>
      </div>
    </main>
  );
}
