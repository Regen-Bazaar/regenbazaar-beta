import Link from "next/link";
import type { Metadata } from "next";
import { Icon } from "../../components/ui/Icon";
import { GIVETH_DONOR_GUIDE, GIVETH_QF, IMAGE, RB_ON_GIVETH, STAMPS, TEXT, type Fig, type Lang, type Part } from "./content";
import "./qf-guide.css";

const PATH: Record<Lang, string> = { en: "/qf-guide", ru: "/qf-guide/ru" };

export function qfGuideMetadata(lang: Lang): Metadata {
  const t = TEXT[lang];
  return {
    title: { absolute: t.title },
    description: t.description,
    alternates: { canonical: PATH[lang], languages: { en: PATH.en, ru: PATH.ru } },
    openGraph: { type: "article", title: t.title, description: t.description, url: PATH[lang], locale: lang === "ru" ? "ru_RU" : "en_US" },
    twitter: { card: "summary_large_image", title: t.title, description: t.description },
  };
}

function Parts({ parts }: { parts: Part[] }) {
  return parts.map((p, i) =>
    typeof p === "string" ? (
      <span key={i}>{p}</span>
    ) : "btn" in p ? (
      <span key={i} className="qf-btn">
        {p.btn}
      </span>
    ) : p.href.startsWith("#") ? (
      <a key={i} href={p.href} className="link">
        {p.link}
      </a>
    ) : (
      <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="link">
        {p.link}
      </a>
    ),
  );
}

// A screenshot of Giveth or Passport in a light frame, with its one-line caption.
function Shot({ fig, n }: { fig: Fig; n?: number }) {
  return (
    <figure className={`qf-fig${fig.wide ? " qf-fig-wide" : ""}`}>
      <div className="qf-frame">
        <picture>
          {fig.m && <source media="(max-width: 639px)" srcSet={fig.m.img} width={fig.m.w} height={fig.m.h} />}
          {/* eslint-disable-next-line @next/next/no-img-element -- static screenshot */}
          <img src={fig.img} alt={fig.alt} width={fig.w} height={fig.h} loading="lazy" />
        </picture>
      </div>
      <figcaption>
        {n !== undefined && (
          <span className="qf-fn" aria-hidden="true">
            {n}
          </span>
        )}
        <span>
          <Parts parts={fig.cap} />
        </span>
      </figcaption>
    </figure>
  );
}

function Ifs({ ifs }: { ifs?: Part[][] }) {
  if (!ifs?.length) return null;
  return (
    <ul className="qf-ifs">
      {ifs.map((l, j) => (
        <li key={j}>
          <Icon name={j === ifs.length - 1 ? "check" : "chev"} className="ic-sm" />
          <span>
            <Parts parts={l} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Notes({ notes }: { notes?: Part[][] }) {
  if (!notes?.length) return null;
  return (
    <ul className="qf-notes">
      {notes.map((n, j) => (
        <li key={j}>
          <Icon name="alert" className="ic-sm" />
          <span>
            <Parts parts={n} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function QfGuide({ lang }: { lang: Lang }) {
  const t = TEXT[lang];
  const [s1, s2, s3] = t.steps;
  const nf = new Intl.NumberFormat(lang === "ru" ? "ru-RU" : "en-US");
  const max = STAMPS[0].pts;
  return (
    <main className="page-wrap qf" lang={t.htmlLang}>
      <header className="qf-hero">
        <div className="qf-hero-text">
          <div className="qf-top">
            <p className="qf-round">{t.round}</p>
            <nav className="seg qf-lang" aria-label={lang === "ru" ? "Язык" : "Language"}>
              <Link href={PATH.en} hrefLang="en" aria-current={lang === "en" ? "page" : undefined}>
                EN
              </Link>
              <Link href={PATH.ru} hrefLang="ru" aria-current={lang === "ru" ? "page" : undefined}>
                RU
              </Link>
            </nav>
          </div>
          <h1>{t.h1}</h1>
          <p className="qf-lead">{t.lead}</p>
          <a href={GIVETH_QF} target="_blank" rel="noopener noreferrer" className="btn btn-primary qf-go">
            {t.qfLink}
          </a>
          <ol className="qf-jump">
            {t.steps.map((s, i) => (
              <li key={s.title}>
                <a href={`#step-${i + 1}`} className={`qf-chip qf-c${i + 1}`}>
                  <span className="qf-num">{i + 1}</span>
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </div>
        <aside className="qf-card">
          <a href={IMAGE.tall.src} target="_blank" rel="noopener">
            {/* eslint-disable-next-line @next/next/no-img-element -- static picture; the downloads are the original files */}
            <img src={IMAGE.show} alt={t.imageAlt} className="art" width={1080} height={1350} />
          </a>
          <a href={IMAGE.tall.src} download={IMAGE.tall.file} className="btn btn-secondary btn-block">
            <Icon name="download" />
            {t.download}
          </a>
          <a href={IMAGE.wide.src} download={IMAGE.wide.file} className="textlink">
            <Icon name="download" />
            {t.downloadWide}
          </a>
          <p className="hint">{[t.imageNote, t.imageCaption].filter(Boolean).join(" ")}</p>
        </aside>
      </header>

      <section className="qf-step qf-c1" id="step-1">
        <h2>
          <span className="qf-num">1</span>
          {s1.title}
        </h2>
        <p className="qf-line">
          <Parts parts={s1.line} />
        </p>
        <div className="qf-figs">
          {s1.figs.map((f) => (
            <Shot key={f.img} fig={f} />
          ))}
        </div>
        {s1.warn && (
          <p className="qf-warn">
            <Icon name="alert" />
            <span>
              <Parts parts={s1.warn} />
            </span>
          </p>
        )}
      </section>

      <section className="qf-step qf-c2" id="step-2">
        {s2.tag && <p className="qf-tag">{s2.tag}</p>}
        <h2>
          <span className="qf-num">2</span>
          {s2.title}
        </h2>
        <p className="qf-line">
          <Parts parts={s2.line} />
        </p>
        <div className="qf-figs">
          {s2.figs.map((f) => (
            <Shot key={f.img} fig={f} />
          ))}
        </div>
        <Ifs ifs={s2.ifs} />

        <details className="qf-more" id="strip">
          <summary>{t.stripTitle}</summary>
        <ul className="qf-strips">
          {t.strip.map((st) => (
            <li key={st.says} className={st.done ? "qf-strip-done" : undefined}>
              <span className="qf-strip">
                {st.done ? <Icon name="check" className="ic-sm" /> : <Icon name="alert" className="ic-sm" />}
                <span>
                  {st.says}
                  {st.btn && (
                    <>
                      {" "}
                      <b>{st.btn}</b>
                    </>
                  )}
                </span>
              </span>
              <span className="qf-todo">
                <Icon name="chev" className="ic-sm" />
                {st.todo}
              </span>
            </li>
          ))}
        </ul>
        </details>

        <h3 id="passport">{t.passportTitle}</h3>
        <div className="qf-pp">
          <Shot fig={t.passport.fig} />
          <ol className="qf-pp-lines">
            {t.passport.lines.map((l, j) => (
              <li key={j}>
                <Parts parts={l} />
              </li>
            ))}
          </ol>
        </div>
        <div className="qf-stamps">
          <h4>{t.passport.stampsTitle}</h4>
          <ul>
            {STAMPS.map((s) => (
              <li key={s.name}>
                <span className="qf-stamp-name">{s.name}</span>
                <span className="qf-bar" aria-hidden="true">
                  <span style={{ width: `${(s.pts / max) * 100}%` }} />
                </span>
                <span className="qf-stamp-pts">{nf.format(s.pts)}</span>
              </li>
            ))}
          </ul>
          <p className="hint">
            <span>
              <Parts parts={t.passport.source} />
            </span>
          </p>
        </div>
      </section>

      <section className="qf-step qf-c3" id="step-3">
        <h2>
          <span className="qf-num">3</span>
          {s3.title}
        </h2>
        <p className="qf-line">
          <Parts parts={s3.line} />
        </p>
        <div className="qf-figs qf-figs-seq">
          {s3.figs.map((f, i) => (
            <Shot key={f.img} fig={f} n={i + 1} />
          ))}
        </div>
        <Notes notes={s3.notes} />
      </section>

      <section className="qf-know">
        <h2>{t.knowTitle}</h2>
        <ul>
          {t.know.map((k) => (
            <li key={k.text} className="card">
              <span className="icbox">
                <Icon name={k.icon} />
              </span>
              <span>{k.text}</span>
            </li>
          ))}
        </ul>
        <div className="qf-links">
          <a href={GIVETH_QF} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
            {t.qfLink}
          </a>
          <a href={GIVETH_DONOR_GUIDE} target="_blank" rel="noopener noreferrer" className="textlink">
            <Icon name="book" />
            {t.officialLink}
          </a>
        </div>
      </section>

      <footer className="qf-foot">
        <p>{t.checked}</p>
        <p>{t.byline}</p>
        <p className="qf-rb">
          {t.rbLine}{" "}
          <a href={RB_ON_GIVETH} target="_blank" rel="noopener noreferrer" className="link">
            {t.rbLink}
          </a>
        </p>
      </footer>
    </main>
  );
}
