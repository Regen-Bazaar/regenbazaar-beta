import { ListingCardSkeleton } from "../../components/ListingCard";
import "./home.css";

// The home page while its lists are read: the headline is already there, cards keep their real height.
export default function Loading() {
  const cards = Array.from({ length: 3 }, (_, i) => <ListingCardSkeleton key={i} />);
  return (
    <main className="page-wrap hm" aria-busy="true">
      <p className="sr-only" role="status">
        Loading the home page
      </p>
      <div className="hm-top">
        <div className="hm-hero">
          <h1>You buy impact that already happened</h1>
          <p>The money goes straight to the people who created it, and they put it into the next piece of work.</p>
          <div className="hm-cta" aria-hidden="true">
            <span className="skel h-12 w-full lg:w-40" />
            <span className="skel h-12 w-full lg:w-56" />
          </div>
        </div>
        <div className="hm-fan" aria-hidden="true">
          {cards}
        </div>
      </div>
      <div className="sec hm-how" aria-hidden="true">
        <span className="skel h-7 w-40" />
        <span className="skel h-[104px] w-full" />
      </div>
      <div className="sec hm-fresh" aria-hidden="true">
        <span className="skel h-7 w-56" />
        <div className="flex flex-col gap-2.5">{cards}</div>
      </div>
      <div className="sec hm-counts" aria-hidden="true">
        <span className="skel h-7 w-40" />
        <div className="hm-tiles">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="skel h-[104px]" />
          ))}
        </div>
      </div>
    </main>
  );
}
