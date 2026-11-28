import { ListingCardSkeleton } from "../../components/ListingCard";

export default function Loading() {
  return (
    <main className="page-wrap flex flex-col gap-5 py-5 lg:gap-8 lg:py-10" aria-busy="true">
      <h1 className="text-[1.875rem] lg:text-[clamp(2.5rem,4vw,3.5rem)]">Marketplace</h1>
      <p className="sr-only" role="status">
        Loading impacts
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-7 xl:grid-cols-[280px_minmax(0,1fr)]">
        <div className="flex flex-col gap-5" aria-hidden="true">
          <span className="skel h-12 w-full" />
          <span className="skel h-11 w-full" />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <span className="skel h-5 w-9/12" aria-hidden="true" />
          <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2 xl:gap-4">
            {Array.from({ length: 6 }, (_, i) => (
              <ListingCardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
