import { Icon } from "../../components/ui/Icon";
import { DONE, EXPLORING, LATER, NEXT, NOW, PART2, ROADMAP_INTRO, type AheadPhase, type StepState } from "../../lib/roadmap";

export const metadata = {
  title: "Roadmap",
  description: "What Regen Bazaar has built, what is in work and what comes after, in order.",
  alternates: { canonical: "/roadmap" },
};

const doneCount = DONE.reduce((n, g) => n + g.items.length, 0);
const lastMonth = `${DONE[DONE.length - 1].when} ${DONE[DONE.length - 1].year}`;
const aheadCount = NEXT.length + LATER.length;

function Pip({ state }: { state: StepState }) {
  const cls =
    state === 1
      ? "border-ok bg-ok"
      : state === 2
        ? "border-gold bg-[linear-gradient(90deg,var(--color-gold)_50%,transparent_50%)]"
        : "border-line-strong";
  const label = state === 1 ? "done" : state === 2 ? "in work" : "not started";
  return (
    <span className={`mt-1.5 inline-flex h-3 w-3 shrink-0 rounded-full border-[1.5px] ${cls}`}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function Head({ id, title, tag, tagCls }: { id: string; title: string; tag: string; tagCls: string }) {
  return (
    <div className="flex items-center gap-3" id={id}>
      <h2 className="text-2xl">{title}</h2>
      <span className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${tagCls}`}>{tag}</span>
    </div>
  );
}

function IconDisc({ name, now }: { name: Parameters<typeof Icon>[0]["name"]; now?: boolean }) {
  return (
    <span
      className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${now ? "border-[1.5px] border-gold bg-accent-tint" : "bg-raised"}`}
    >
      <Icon name={name} className="h-5 w-5" />
    </span>
  );
}

function AheadCard({ p }: { p: AheadPhase }) {
  const shown = p.steps.slice(0, p.preview);
  const rest = p.steps.slice(p.preview);
  return (
    <li className="card overflow-hidden p-3.5">
      <div className="flex items-center gap-3">
        <IconDisc name={p.icon} />
        <h3 className="text-lg leading-tight">{p.title}</h3>
      </div>
      <p className="mt-2 text-[0.9375rem] leading-snug text-muted">{p.goal}</p>
      {shown.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-2.5">
          {shown.map((s) => (
            <li key={s} className="flex gap-2 text-[0.9375rem] leading-snug">
              <Pip state={0} />
              <span>{s}</span>
            </li>
          ))}
        </ul>
      )}
      <details className="group -mx-3.5 -mb-3.5 mt-2.5 border-t border-line">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3.5 text-[0.9375rem] leading-snug text-accent [&::-webkit-details-marker]:hidden">
          <span>
            {p.preview > 0 ? "All" : ""} {p.steps.length} steps
          </span>
          <Icon name="down" className="h-5 w-5 transition-transform group-open:rotate-180" />
        </summary>
        <ul className="space-y-1.5 px-3.5 pb-3.5 pt-1">
          {(p.preview > 0 ? rest : p.steps).map((s) => (
            <li key={s} className="flex gap-2 text-[0.9375rem] leading-snug">
              <Pip state={0} />
              <span>{s}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

export default function Roadmap() {
  return (
    <main className="page-wrap py-10 md:py-14">
      <h1 className="text-[clamp(2.5rem,4vw,3.5rem)]">Roadmap</h1>
      <p className="mt-3 max-w-[62ch] text-lg text-muted">{ROADMAP_INTRO}</p>

      <nav aria-label="Roadmap sections" className="mt-6 grid max-w-[620px] grid-cols-3 gap-2">
        <a href="#done" className="flex min-h-16 flex-col justify-center rounded-xl border border-ok px-3 py-2">
          <b className="font-display text-[1.4rem] font-normal leading-none text-ok">Done</b>
          <span className="text-sm text-muted">through {lastMonth}</span>
        </a>
        <a href="#now" className="flex min-h-16 flex-col justify-center rounded-xl border border-gold bg-accent-tint px-3 py-2">
          <b className="font-display text-[1.4rem] font-normal leading-none">Now</b>
          <span className="text-sm text-muted">{NOW.length} phases in work</span>
        </a>
        <a href="#ahead" className="flex min-h-16 flex-col justify-center rounded-xl border border-line-strong px-3 py-2">
          <b className="font-display text-[1.4rem] font-normal leading-none">Ahead</b>
          <span className="text-sm text-muted">{aheadCount} phases, in order</span>
        </a>
      </nav>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.1fr)] lg:gap-8 xl:gap-10">
        <section className="space-y-4">
          <Head id="done" title="Done" tag={`${doneCount} milestones`} tagCls="bg-ok text-bg" />
          <div className="flex flex-col">
            {DONE.map((g) => (
              <div key={g.when + (g.year ?? "")} className="relative grid grid-cols-[64px_minmax(0,1fr)] gap-3 pb-4 before:absolute before:bottom-[-6px] before:left-[70px] before:top-1.5 before:w-0.5 before:bg-ok before:opacity-35 last:pb-0 last:before:hidden">
                <div className="pt-0.5 font-display text-[1.05rem] leading-tight">
                  {g.when}
                  {g.year && <small className="block font-serif text-[0.8125rem] text-muted">{g.year}</small>}
                </div>
                <ul className="space-y-2.5 pl-5">
                  {g.items.map((it) => (
                    <li key={it.title} className="relative grid grid-cols-[22px_minmax(0,1fr)] items-start gap-2.5">
                      <span className="absolute -left-[19px] top-2 h-2.5 w-2.5 rounded-full bg-ok shadow-[0_0_0_3px_var(--color-bg)]" aria-hidden="true" />
                      <Icon name={it.icon} className="mt-0.5 h-[22px] w-[22px] text-ok" />
                      <div>
                        <b className="block font-semibold leading-tight">{it.title}</b>
                        <span className="block text-sm leading-snug text-muted">{it.note}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <Head id="now" title="Now" tag="in work" tagCls="bg-gold text-ink" />
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted" aria-label="Key">
            <span className="inline-flex items-center gap-1.5"><Pip state={1} /> done</span>
            <span className="inline-flex items-center gap-1.5"><Pip state={2} /> in work</span>
            <span className="inline-flex items-center gap-1.5"><Pip state={0} /> not started</span>
          </p>
          <ul className="space-y-4">
            {NOW.map((p) => (
              <li key={p.id} className="card !border-[1.5px] !border-gold p-3.5">
                <div className="flex items-center gap-3">
                  <IconDisc name={p.icon} now />
                  <h3 className="text-lg leading-tight">{p.title}</h3>
                </div>
                <p className="mt-2 text-[0.9375rem] leading-snug">{p.state}</p>
                <ul className="mt-3 space-y-1 border-t border-line pt-2.5">
                  {p.steps.map((s) => (
                    <li key={s.text} className="flex gap-2 text-[0.9375rem] leading-snug">
                      <Pip state={s.state} />
                      <span>{s.text}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-4">
          <Head id="ahead" title="Ahead" tag="order only, no dates" tagCls="bg-raised text-muted" />
          <h3 className="mt-2 flex">
            <span className="rounded-full border-[1.5px] border-primary px-2.5 py-0.5 text-sm font-semibold text-primary">next</span>
          </h3>
          <ul className="space-y-4">
            {NEXT.map((p) => (
              <AheadCard key={p.id} p={p} />
            ))}
          </ul>
          <h3 className="mt-2 flex">
            <span className="rounded-full bg-raised px-2.5 py-0.5 text-sm font-semibold text-muted">later</span>
          </h3>
          <ul className="space-y-4">
            {LATER.map((p) => (
              <AheadCard key={p.id} p={p} />
            ))}
          </ul>
        </section>
      </div>

      <div className="mt-12 grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-2 lg:gap-8">
        <section className="space-y-4">
          <Head id="part2" title="Part 2: companies" tag="parked" tagCls="bg-raised text-muted" />
          <div className="rounded-2xl border border-dashed border-line-strong p-4">
            <div className="flex items-center gap-3">
              <IconDisc name="city" />
              <p className="text-[0.9375rem] leading-snug text-muted">{PART2.note}</p>
            </div>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {PART2.items.map((t) => (
                <li key={t} className="rounded-full bg-raised px-2.5 py-1 text-sm">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="space-y-4">
          <Head id="exploring" title="Exploring" tag="not promised" tagCls="bg-raised text-muted" />
          <ul className="card px-4 py-1">
            {EXPLORING.map((e) => (
              <li key={e.text} className="grid min-h-11 grid-cols-[28px_minmax(0,1fr)] items-center gap-2.5 border-t border-line py-1.5 text-[0.9375rem] leading-snug first:border-t-0">
                <Icon name={e.icon} className="h-5 w-5 text-muted" />
                <span>{e.text}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
