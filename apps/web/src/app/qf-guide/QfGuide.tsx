import Link from "next/link";
import type { Metadata } from "next";
import { Icon } from "../../components/ui/Icon";
import { GIVETH_DONOR_GUIDE, GIVETH_QF, IMAGES, RB_ON_GIVETH, TEXT, type Inset, type Lang, type Part } from "./content";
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

function Line({ parts }: { parts: Part[] }) {
  return (
    <p>
      {parts.map((p, i) =>
        typeof p === "string" ? (
          <span key={i}>{p}</span>
        ) : "href" in p ? (
          p.href.startsWith("#") ? (
            <a key={i} href={p.href} className="link">
              {p.link}
            </a>
          ) : (
            <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="link">
              {p.link}
            </a>
          )
        ) : (
          <span key={i} className="qf-btn">
            {p.btn}
          </span>
        ),
      )}
    </p>
  );
}

function Strip({ inset }: { inset: Inset }) {
  // eslint-disable-next-line @next/next/no-img-element -- small static screenshot, shown at its own size
  return <img src={inset.img} alt={inset.alt} width={inset.width} height={inset.height} className="qf-inset" />;
}

export function QfGuide({ lang }: { lang: Lang }) {
  const t = TEXT[lang];
  const img = IMAGES[lang];
  return (
    <main className="page-wrap qf" lang={t.htmlLang}>
      <div className="qf-top">
        <p className="qf-round">{t.round}</p>
        <nav className="seg qf-lang" aria-label="Language">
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

      <div className="qf-cols">
        <div className="qf-main">
          <ol className="qf-steps">
            {t.steps.map((s, i) => (
              <li key={s.title} className={`card qf-step${s.flag ? " qf-step-key" : ""}`}>
                <span className="qf-n" aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  {s.flag && <span className="badge badge-gold qf-flag">{s.flag}</span>}
                  <h2>{s.title}</h2>
                  {s.body.map((b, j) =>
                    Array.isArray(b) ? (
                      <Line key={j} parts={b} />
                    ) : (
                      <Strip key={j} inset={b} />
                    ),
                  )}
                  {s.small.length > 0 && (
                    <ul className="qf-small">
                      {s.small.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ol>

          <section className="sec" id="passport">
            <h2>{t.passportTitle}</h2>
            <ol className="card qf-pp">
              {t.passport.map((b, j) => (
                <li key={j}>
                  <Line parts={b} />
                </li>
              ))}
            </ol>
          </section>

          <div className="card qf-tip">
            <span className="icbox">
              <Icon name="users" />
            </span>
            <div>
              <b>{t.tipTitle}</b>
              <span>{t.tip}</span>
            </div>
          </div>
          <p className="hint">
            <Icon name="star" />
            <span>{t.footnote}</span>
          </p>

          <section className="sec">
            <h2>{t.linksTitle}</h2>
            <div className="qf-links">
              <a href={GIVETH_QF} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                {t.qfLink}
              </a>
              <a href={GIVETH_DONOR_GUIDE} target="_blank" rel="noopener noreferrer" className="textlink">
                <Icon name="book" />
                {t.officialLink}
              </a>
            </div>
          </section>
        </div>

        {img && (
          <aside className="qf-pic">
            {/* eslint-disable-next-line @next/next/no-img-element -- static picture, served as is for download */}
            <img src={img.src} alt={t.imageAlt} className="art" width={1080} height={1350} />
            <a href={img.src} download={img.file} className="btn btn-secondary btn-block">
              <Icon name="download" />
              {t.download}
            </a>
            <p className="hint">{t.imageCaption}</p>
          </aside>
        )}
      </div>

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
