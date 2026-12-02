import "./ranks.css";

// Ranks while a board is read: rows keep the height of a real row.
export default function Loading() {
  return (
    <main className="page-wrap flex flex-col gap-5 py-5 lg:gap-6 lg:py-10" aria-busy="true">
      <h1 className="text-[1.875rem] lg:text-[clamp(2.5rem,4vw,3.5rem)]">Ranks</h1>
      <p className="sr-only" role="status">
        Loading the board
      </p>
      <div className="flex gap-2 overflow-hidden" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => (
          <span key={i} className="skel h-11 w-32 shrink-0 !rounded-full" />
        ))}
      </div>
      <span className="skel h-11 w-full max-w-[420px] !rounded-full" aria-hidden="true" />
      <div className="card rk-list" aria-hidden="true">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="rk-row border-t border-line first:border-t-0">
            <span className="skel mx-auto h-9 w-9 !rounded-full" />
            <span className="rk-face !bg-transparent" />
            <span className="flex flex-col gap-1.5">
              <span className="skel h-5 w-8/12" />
              <span className="skel h-4 w-6/12" />
            </span>
            <span className="skel h-8 w-12" />
            <span className="skel h-12 w-12 !rounded-full" />
          </div>
        ))}
      </div>
    </main>
  );
}
