import Link from "next/link";
import { getDb } from "../../lib/db";
import { currentNetwork } from "../../lib/network-server";
import { publicPartners } from "../../lib/partners";
import { partnerImpacts } from "../../lib/partner-impacts";
import { STANDARD_PARTNER_BPS, listedPartners } from "../../lib/partner-public";
import { PartnerCell, PartnerLogo } from "../../components/partners/PartnerBits";
import { SplitBar } from "../../components/impact/parts";
import { Icon, type IconName } from "../../components/ui/Icon";

export const metadata = {
  title: "Partners",
  description: "Apps and organisations whose users, members or volunteers did the work. A partner gets a share of each sale.",
  alternates: { canonical: "/partners" },
};

export const dynamic = "force-dynamic";

const FLOW: [IconName, string, string][] = [
  ["users", "People", "do the work"],
  ["list", "Partner", "keeps the record"],
  ["shield", "Check", "by the partner or a validator"],
  ["store", "Buyer", "buys editions"],
];
const JOIN: [IconName, string, string][] = [
  ["text", "Apply", "say what you do and where the record is"],
  ["chat", "Answer", "we read it and write to you"],
  ["sign", "Sign", "the terms, with your wallet, no fee"],
  ["store", "Start", "impact creators name you when they tokenize"],
];

function Steps({ steps, mine }: { steps: [IconName, string, string][]; mine?: string }) {
  return (
    <ol className="psteps">
      {steps.map(([icon, title, text]) => (
        <li key={title}>
          <span className={title === mine ? "plogo" : "icbox"}>
            <Icon name={icon} />
          </span>
          <span>
            <b>{title}</b>
            {text}
          </span>
        </li>
      ))}
    </ol>
  );
}

const Become = () => (
  <Link href="/partners/apply" className="btn btn-primary">
    Become a partner
  </Link>
);

export default async function Partners() {
  const NETWORK = await currentNetwork();
  const db = await getDb();
  const list = listedPartners(await publicPartners(db));
  const one = list.length === 1 ? list[0] : null;
  const impacts = list.length > 1 ? await partnerImpacts(db, NETWORK, list) : null;

  return (
    <main className="page-wrap pp">
      <div className="pp-hero">
        <div className="pp-lead">
          <h1>Partners bring impact here</h1>
          <p>
            A partner is an app or an organisation whose users, members or volunteers do the work. They sell it here as impact creators, and the partner
            gets a share of each sale.
          </p>
          <Become />
        </div>
        <div className="card pp-flow">
          <Steps steps={FLOW} mine="Partner" />
          <div className="psplit">
            <span>Who gets the money, in the same transaction</span>
            <SplitBar partner={{ name: "Partner", feeBps: STANDARD_PARTNER_BPS }} />
          </div>
        </div>
      </div>

      {one && (
        <section className="sec" aria-labelledby="p-list">
          <h2 id="p-list">First partner</h2>
          <div className="card pone">
            <div className="pone-who">
              <PartnerLogo partner={one} />
              <div>
                <h3>{one.name}</h3>
                {(one.intro ?? one.description) && <p>{one.intro ?? one.description}</p>}
              </div>
            </div>
            <Link href={`/partners/${one.slug}`} className="btn btn-secondary">
              See {one.name}
            </Link>
          </div>
        </section>
      )}
      {impacts && (
        <section className="sec" aria-labelledby="p-list">
          <h2 id="p-list">Partners today</h2>
          <div className="pgrid">
            {list.map((p) => (
              <PartnerCell
                key={p.id}
                partner={p}
                href={`/partners/${p.slug}`}
                onSale={impacts.get(p.id)?.rows.filter((r) => r.buyable) ?? []}
                long
                className="card"
              />
            ))}
          </div>
        </section>
      )}

      <section className="sec" aria-labelledby="p-fit">
        <h2 id="p-fit">Who fits</h2>
        <ul className="pfit">
          <li>
            <span className="ppic" aria-hidden="true">
              <span className="grp">
                {[0, 1, 2, 3].map((i) => (
                  <i key={i}>
                    <Icon name="user" />
                  </i>
                ))}
              </span>
              <Icon name="chev" className="ic-sm" />
              <span className="plogo">
                <Icon name="list" />
              </span>
            </span>
            <div>
              <b>Other people did the work</b>
              <p>Your users, members or volunteers. They are the impact creators and get the main share.</p>
            </div>
          </li>
          <li>
            <span className="ppic" aria-hidden="true">
              <span className="prec">
                {(["calendar", "pin", "camera"] as const).map((n) => (
                  <span key={n}>
                    <Icon name={n} />
                    <i />
                  </span>
                ))}
              </span>
            </span>
            <div>
              <b>You keep a record of it</b>
              <p>An app, a public feed or a dated list that a validator can open.</p>
            </div>
          </li>
          <li>
            <span className="ppic" aria-hidden="true">
              <span className="prec">
                <span>
                  <Icon name="check" />
                  <i />
                </span>
                <span className="bad">
                  <Icon name="flag" />
                  <i />
                </span>
                <span>
                  <Icon name="check" />
                  <i />
                </span>
              </span>
            </span>
            <div>
              <b>You answer for the record</b>
              <p>If an entry turns out to be false, you tell us.</p>
            </div>
          </li>
        </ul>
        <Link href="/tokenize" className="textlink self-start">
          <Icon name="plus" />
          You did the work yourself? Tokenize it as an impact creator
        </Link>
      </section>

      <section className="card pjoin" aria-labelledby="p-join">
        <h2 id="p-join">How to join</h2>
        <Steps steps={JOIN} />
        <Become />
      </section>
    </main>
  );
}
