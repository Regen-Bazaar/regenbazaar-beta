// Readable text for action log lines (the log stores technical before/after values).
export type LogLineLike = {
  action: string;
  before: unknown;
  after: unknown;
  note: string | null;
  result: string;
  error: string | null;
};

const ACTION_TEXT: Record<string, string> = {
  sign_in: "Signed in",
  sign_in_refused: "Sign-in refused",
  sign_out: "Signed out",
  proof_check: "Proof links checked",
  set_proof_level: "Proof level set",
  set_esm: "Environmental sensitivity confirmed",
  approve: "Approved",
  reject: "Rejected",
  request_info: "Asked for more proof",
  open_impact: "Opened the impact",
  add_note: "Added an internal note",
  set_place_names: "Place names saved",
  partner_create: "Partner added",
  partner_pause: "Partner sales stopped",
  partner_resume: "Partner sales resumed",
  partner_detach: "Partner detached from a listing",
  partner_member_add: "Person added to a partner team",
  partner_member_remove: "Person removed from a partner team",
  partner_invite: "Partner invitation link made",
  partner_accept: "Partner signed its terms",
  partner_activate: "Partner activated",
  partner_confirm_impact: "Partner answered about an impact",
  application_decide: "Partner application answered",
  validator_add: "Validator added",
  validator_remove: "Validator removed",
  role_change: "Role changed",
  first_admin: "First admin created",
  withdraw_request: "Withdrawal requested",
  withdraw_approve: "Withdrawal approved",
  withdraw_reject: "Withdrawal rejected",
  edition_limit_lift: "Edition limit lifted",
  sales_switch: "Sales switch changed",
  sanctions_hit: "Wallet on the sanctions list refused",
  sanctions_stale: "Sales paused: sanctions list too old",
  photo_hide: "Photo hidden",
  photo_show: "Photo shown again",
  resubmit: "Edited and sent again by the impact creator",
};

export const actionTitle = (a: string) => ACTION_TEXT[a] ?? a.replace(/_/g, " ");

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const word = (v: unknown) => String(v).replace(/_/g, " ");

const FIELD_TEXT: Record<string, string> = {
  status: "status",
  proofLevel: "proof level",
  esm: "sensitivity",
  impactValue: "Impact Value",
  network: "network",
  tokenId: "tRWI",
  partnerId: "partner",
  links: "links",
  role: "role",
  placeNames: "places",
};

/** "status pending verification → rejected", "proof level P1 → P2". Unknown shapes fall back to key: value pairs. */
export function describeChange(l: Pick<LogLineLike, "before" | "after">): string {
  const b = obj(l.before);
  const a = obj(l.after);
  // A partner's answer is read as a sentence; the partner's id is not shown.
  if (a.answer === "ours") return "signed that it is theirs";
  if (a.answer === "not_ours") return `signed that it is not theirs${a.reason ? `: “${a.reason}”` : ""}`;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => k !== "easUid" && k !== "existing" && k !== "noteId" && k !== "requestId");
  const parts: string[] = [];
  for (const k of keys) {
    const name = FIELD_TEXT[k] ?? word(k);
    const from = b[k];
    const to = a[k];
    const t = (v: unknown) => (v === null || v === undefined || v === "" ? "none" : Array.isArray(v) ? v.join(", ") || "none" : word(v));
    if (k in b && k in a && JSON.stringify(from) !== JSON.stringify(to)) parts.push(`${name}: ${t(from)} → ${t(to)}`);
    else if (!(k in b) && k in a && to !== undefined) parts.push(`${name}: ${t(to)}`);
    else if (k in b && !(k in a)) parts.push(`${name} was ${t(from)}`);
    else if (k in b && k in a) parts.push(`${name}: ${t(to)} (unchanged)`);
  }
  return parts.join(" · ");
}

export function describeLine(l: LogLineLike): { title: string; detail: string } {
  const detail = [describeChange(l), l.note ? `reason: ${l.note}` : "", l.result === "failed" ? `failed: ${l.error ?? "unknown error"}` : ""].filter(Boolean).join(" · ");
  return { title: actionTitle(l.action), detail };
}
