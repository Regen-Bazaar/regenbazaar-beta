import Link from "next/link";
import type { Metadata } from "next";
import { Icon } from "../../components/ui/Icon";
import { GIVETH_DONOR_GUIDE, GIVETH_QF, IMAGE, RB_ON_GIVETH, TEXT, type Lang, type Part, type Section, type Shot } from "./content";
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

function ShotImg({ shot }: { shot: Shot }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small static screenshot, shown at its own size
    <img src={shot.img} alt={shot.alt} width={shot.w} height={shot.h} className="qf-shot" style={{ maxWidth: shot.w }} loading="lazy" />
  );
}

function Detail({ s }: { s: Section }) {
  const List = s.ordered ? "ol" : "ul";
  return (
    <section className="sec qf-sec" id={s.id}>
      <h3>{s.title}</h3>
      {s.intro && (
        <p className="qf-intro">
          <Parts parts={s.intro} />
        </p>
      )}
      <List className={`card qf-items${s.ordered ? " qf-ol" : ""}`}>
        {s.items.map((it, j) => (
          <li key={j}>
            <p>
              <Parts parts={it.parts} />
            </p>
            {it.shot && <ShotImg shot={it.shot} />}
          </li>
        ))}
      </List>
      {s.table && (
        <div className="qf-table">
          <table className="card">
            <thead>
              <tr>
                <th scope="col">{s.table.head[0]}</th>
                <th scope="col">{s.table.head[1]}</th>
              </tr>
            </thead>
            <tbody>
              {s.table.rows.map(([name, pts]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{pts}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            <span>
              <Parts parts={s.table.source} />
            </span>
          </p>
        </div>
      )}
    </section>
  );
}

export function QfGuide({ lang }: { lang: Lang }) {
  const t = TEXT[lang];
  return (
    <main className="page-wrap qf" lang={t.htmlLang}>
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

      <div className="qf-cols">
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
                    <p key={j}>
                      <Parts parts={b} />
                    </p>
                  ) : (
                    <ShotImg key={j} shot={b} />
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

        <aside className="qf-pic">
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
      </div>

      <div className="qf-detail">
        <h2>{t.detailTitle}</h2>
        {t.sections.map((s) => (
          <Detail key={s.id} s={s} />
        ))}

        <section className="sec">
          <h3>{t.linksTitle}</h3>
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
