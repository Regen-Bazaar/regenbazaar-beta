export default function Loading() {
  return (
    <main className="page-wrap py-4 lg:py-8" aria-busy="true">
      <p className="sr-only" role="status">
        Loading the impact
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-7" aria-hidden="true">
        <div className="flex flex-col gap-5">
          <span className="skel h-6 w-32" />
          <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3.5">
            <span className="skel aspect-square w-full" />
            <span className="skel h-14 w-10/12" />
          </div>
          <div className="tiles">
            <span className="skel h-24" />
            <span className="skel h-24" />
            <span className="skel h-24" />
          </div>
          <span className="skel h-44 w-full" />
        </div>
        <div className="flex flex-col gap-5">
          <span className="skel h-28 w-full" />
          <span className="skel h-64 w-full" />
        </div>
      </div>
    </main>
  );
}
