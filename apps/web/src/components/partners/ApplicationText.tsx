// What an application says, as the applicant and the admin read it.
import type { ApplicationFields } from "../../lib/partner-application-form";
import { areaName } from "../my-impact/data";

const bare = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

// "About 40 dives" follows the countries, so its first word loses the capital; names keep theirs.
const midSentence = (v: string) => v.replace(/^(About|Around|Roughly|Approximately|Up to|Nearly|Almost|Some|Over|Under|Between)\b/, (w) => w.toLowerCase());

const Site = ({ url }: { url: string }) =>
  /^https?:\/\//.test(url) ? (
    <a className="textlink max-w-full break-all" href={url} target="_blank" rel="noopener noreferrer nofollow">
      {bare(url)}
    </a>
  ) : (
    <>{url}</>
  );

export function ApplicationText({ fields: f, contactLabel }: { fields: ApplicationFields; contactLabel: string }) {
  const rows: [string, React.ReactNode][] = [
    ["Website", <Site key="w" url={f.website} />],
    ["Kind of impact", f.domains.map(areaName).join(", ")],
    ["Who does the work", f.whoDoes],
    ["The record", <Site key="r" url={f.recordUrl} />],
    ["Who checks it", f.recordCheck],
    ["Where and how much", `${f.countries}, ${midSentence(f.volume)} in a month`],
    [contactLabel, f.contact],
  ];
  return (
    <dl className="dl">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
