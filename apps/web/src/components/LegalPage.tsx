import Link from "next/link";
import { LEGAL_UPDATED, SUPPORT_EMAIL, type LegalSection } from "../lib/legal";

/** A short text page: /terms and /privacy. */
export function LegalPage({ title, sections, other }: { title: string; sections: LegalSection[]; other: { href: string; label: string } }) {
  return (
    <main className="page-wrap py-5 lg:py-10">
      <article className="mx-auto flex max-w-2xl flex-col gap-6">
        <header>
          <h1 className="text-[1.875rem] lg:text-[clamp(2.5rem,4vw,3.5rem)]">{title}</h1>
          <p className="mt-2 text-label text-subtle">Updated {LEGAL_UPDATED}</p>
        </header>
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="text-title">{s.title}</h2>
            <p className="mt-1">{s.text}</p>
            {s.email && (
              <a href={`mailto:${SUPPORT_EMAIL}`} className="textlink">
                {SUPPORT_EMAIL}
              </a>
            )}
          </section>
        ))}
        <Link href={other.href} className="textlink self-start">
          {other.label}
        </Link>
      </article>
    </main>
  );
}
