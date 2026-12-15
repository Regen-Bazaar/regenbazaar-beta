// The partner on the review screen: who the creator named, what the partner answered, and what approving does.
// A validator never picks a partner: it is attached only when the creator named it and it confirmed.
import { Icon, type IconName } from "../../../components/ui/Icon";
import { PartnerLogo } from "../../../components/partners/PartnerBits";
import { SplitBar } from "../../../components/impact/parts";
import { bpsToPercent, saleSplitBps } from "../../../lib/partner-share";

export interface ReviewClaim {
  partnerId: string;
  name: string;
  logoPath: string | null;
  feeBps: number;
  kind: "machine" | "member";
  state: "active" | "paused" | "stopped" | "ended";
  stateSince: string | null;
  self: "payout" | "member" | null;
  answer: { answer: "ours" | "not_ours"; at: string; by: string | null; reason: string | null } | null;
}

/** The partner this approval will attach, or "" for none. `record`: a cleanup number is typed (machine kind). */
export function attachedPartner(claim: ReviewClaim | null | undefined, record: boolean): string {
  if (!claim || claim.state !== "active" || claim.self) return "";
  return (claim.kind === "machine" ? record : claim.answer?.answer === "ours") ? claim.partnerId : "";
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function Fact({ icon = "check", warn, children }: { icon?: IconName; warn?: boolean; children: React.ReactNode }) {
  return (
    <li className="vf-fact">
      <span className={`vf-box ${warn ? "vf-box-warn" : "vf-box-on"}`} aria-hidden="true">
        <Icon name={icon} />
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

function Line({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <p className="hint !mt-0">
      <Icon name={icon} />
      <span>{children}</span>
    </p>
  );
}

export function PartnerClaim({ claim, named, record }: { claim: ReviewClaim | null | undefined; named: string; record: boolean }) {
  if (!claim) {
    return (
      <div>
        <span className="field-label">Partner</span>
        <div className="card p-4">
          <b>No partner</b>
          <p className="hint !mt-1">The impact creator named none, so none can be added.</p>
        </div>
      </div>
    );
  }
  const attach = attachedPartner(claim, record) !== "";
  const creator = bpsToPercent(saleSplitBps(0).creator);
  const a = claim.answer;
  let fact: React.ReactNode = null;
  let line: React.ReactNode = null;
  if (claim.state === "ended") {
    fact = <Fact icon="calendar" warn>The partnership ended{claim.stateSince ? ` on ${day(claim.stateSince)}` : ""}</Fact>;
    line = <Line icon="store">This impact is verified without a partner.</Line>;
  } else if (claim.state === "stopped") {
    fact = <Fact icon="lock" warn>Regen Bazaar stopped {claim.name}&apos;s sales</Fact>;
    line = <Line icon="clock">Wait until this is closed, or verify without a partner.</Line>;
  } else if (claim.state === "paused") {
    fact = <Fact icon="pause" warn>New impacts of {claim.name} are paused</Fact>;
    line = <Line icon="clock">Wait until it takes impacts again, or verify without a partner.</Line>;
  } else if (claim.self) {
    fact = <Fact icon="alert" warn>The impact creator&apos;s wallet is {claim.self === "member" ? `in ${claim.name}'s team` : `${claim.name}'s payout wallet`}</Fact>;
    line = <Line icon="users">A partner cannot be the impact creator of the same impact. Verify it without a partner, or reject it.</Line>;
  } else if (claim.kind === "machine") {
    fact = <Fact icon={record ? "check" : "link"} warn={!record}>{record ? `The ${claim.name} record typed below is read before the impact is listed` : `Type the ${claim.name} cleanup number below`}</Fact>;
    if (!record) line = <Line icon="store">Without the record this impact is verified without a partner.</Line>;
  } else if (!a) {
    fact = <Fact icon="clock" warn>They have not answered yet, asked {day(named)}</Fact>;
    line = (
      <div className="note">
        <Icon name="clock" />
        <div>
          <b>Wait for its answer, or verify without a partner</b>
          If you verify now, the impact creator gets {creator} and no partner can be added later.
        </div>
      </div>
    );
  } else if (a.answer === "ours") {
    fact = <Fact>{a.by ?? "A team member"}, a team member, signed that it is theirs, {day(a.at)}</Fact>;
  } else {
    fact = (
      <Fact icon="x" warn>
        They answered that it is not theirs, {day(a.at)}
        {a.reason ? `: “${a.reason}”` : ""}
      </Fact>
    );
    line = <Line icon="store">This impact is verified without a partner.</Line>;
  }
  return (
    <div>
      <span className="field-label">Partner</span>
      <div className="card flex flex-col gap-3.5 p-4">
        <div className="walletbox">
          <PartnerLogo partner={claim} />
          <div>
            <b>{claim.name}</b>
            <span className="label">the impact creator named it as partner</span>
          </div>
        </div>
        <ul className="flex flex-col gap-2">
          <Fact>Named in what the impact creator signed, {day(named)}</Fact>
          {fact}
        </ul>
        {attach && (
          <>
            <div className="psplit">
              <span>If you verify, the partner is attached and each sale pays</span>
              <SplitBar partner={{ name: "Partner", feeBps: claim.feeBps }} />
            </div>
            <Line icon="lock">The partner stays with the impact for good.</Line>
          </>
        )}
        {line}
      </div>
    </div>
  );
}
