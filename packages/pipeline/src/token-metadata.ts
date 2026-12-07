// Builds the PUBLIC tRWI token metadata JSON — the single place that decides what travels with the
// token forever (pinned to IPFS, read by wallets/marketplaces/agents on every resale). It embeds the
// impact DATA directly (name, what was done, quantities, tags, approximate region, dates, IV) so the
// token is self-describing and does NOT depend on our website staying up.
//
// Deliberately EXCLUDED (privacy / permanence): the NGO's raw free-text report, precise geolocation,
// beneficiary PII, raw media, and validator notes. Only an allowlist of safe fields is published.
// Shape is ERC-1155 / OpenSea-compatible (name/description/image/attributes) plus a machine-readable
// `properties` block for AI-agent buyers.

import { actionPhrase, type DomainScoreV02, type ExtractedAction, type FrameworkTags, type ProofLevel } from "@rb/impact-engine";

export interface TokenMetadataInput {
  title: string;
  domain?: string | null;
  actions: ExtractedAction[];
  frameworks?: FrameworkTags | null;
  impactValue: number;
  editions: number;
  regionCode?: string | null; // coarse region only — never precise coordinates
  periodStart?: string | null;
  periodEnd?: string | null;
  tablesVersion: string;
  easUID?: string | null;
  imageUri?: string | null; // ipfs://… set at mint
  externalUrl?: string | null; // optional human link back to the detail page (NOT the source of truth)
  // v0.2 (schema trwi-2): domain scores with physical units, proof level set by the validator, IRIS+ IDs
  methodologyVersion?: string | null;
  domainScores?: DomainScoreV02[] | null;
  proofLevel?: ProofLevel | null;
  iris?: string[] | null;
  // The creator's signature when sending the report: their payout wallet signed a message naming this site and the
  // hash of the report text. Anyone can check the wallet signed it; the report text itself stays private.
  creatorSignature?: { wallet: string; message: string; signature: string } | null;
  // The validator's signature on the approval: their wallet signed a message naming this site and the hash of the
  // decision text (impact, proof level, ESM, partner, the creator's signature). The decision text is public.
  validatorSignature?: { wallet: string; decision: string; message: string; signature: string } | null;
  // A partner's own public record behind this impact (e.g. a DeCleanup cleanup): which records, on which chain, who
  // approved them. The list is fixed here, and the metadata link is fixed in the attestation.
  source?: PartnerSource | null;
}

export interface PartnerSource {
  platform: string;
  chainId: number;
  contract: string;
  submissionIds: string[];
  approvers: string[];
  approvalTxs: string[];
  evidenceLevels: string[];
  reportedWeightKg?: number; // as written by the organiser
  bags?: number;
  hypercertUri?: string;
}

export interface TokenAttribute {
  trait_type: string;
  value: string | number;
  display_type?: "number";
}

export interface TokenMetadata {
  name: string;
  description: string;
  image: string;
  external_url?: string;
  attributes: TokenAttribute[];
  properties: {
    schema: "regen-bazaar/trwi-1" | "regen-bazaar/trwi-2";
    impactValue: number;
    editions: number;
    tablesVersion: string;
    assessment: "platform-assessed (beta)";
    thirdPartyCertified: false;
    frameworks: { sdg: string[]; ebf: string[] };
    actions: ExtractedAction[];
    region?: string;
    period?: { start?: string; end?: string };
    easUID?: string;
    methodologyVersion?: string;
    domainScores?: { domain: string; score: number; physical: { amount: number; unit: string }[] }[];
    proofLevel?: ProofLevel;
    iris?: string[];
    creatorSignature?: { wallet: string; message: string; signature: string; scheme: "eip-4361 personal_sign" };
    validatorSignature?: { wallet: string; decision: string; message: string; signature: string; scheme: "eip-4361 personal_sign" };
    source?: PartnerSource;
  };
}

const PLACEHOLDER_IMAGE = "ipfs://__set_at_mint__";

const pretty = (s: string) => s.replace(/_/g, " ");
const year = (d?: string | null) => (d ? d.slice(0, 4) : undefined);

export function buildTokenMetadata(input: TokenMetadataInput): TokenMetadata {
  const sdg = input.frameworks?.sdg ?? [];
  const ebf = input.frameworks?.ebf ?? [];
  const region = input.regionCode ? pretty(input.regionCode) : undefined;
  const period = [year(input.periodStart), year(input.periodEnd)].filter(Boolean).join("–");

  const deeds = input.actions.map((a) => actionPhrase(a).replace(/^./, (c) => c.toLowerCase()));
  const v02 = input.methodologyVersion === "v0.2";
  const description =
    (deeds.length ? `Verified real-world impact: ${deeds.join("; ")}.` : "Verified real-world impact.") +
    (v02
      ? " Impact Value is Regen Bazaar's own relative index (methodology v0.2, Community layer), not a certification or a carbon credit."
      : " Impact Value is platform-assessed (beta), not third-party certified.");
  const domainScores = v02
    ? (input.domainScores ?? []).map((d) => ({ domain: d.domain, score: d.score, physical: d.physical }))
    : [];

  const attributes: TokenAttribute[] = [];
  if (input.domain) attributes.push({ trait_type: "Impact domain", value: pretty(input.domain) });
  for (const a of input.actions) {
    attributes.push({ trait_type: pretty(a.actionType), value: a.quantity, display_type: "number" });
  }
  for (const d of domainScores) {
    attributes.push({ trait_type: `Domain score: ${pretty(d.domain)}`, value: d.score, display_type: "number" });
    for (const p of d.physical) {
      attributes.push({ trait_type: `${pretty(d.domain)} (${p.unit})`, value: p.amount, display_type: "number" });
    }
  }
  if (v02 && input.proofLevel) attributes.push({ trait_type: "Proof level", value: input.proofLevel });
  attributes.push({ trait_type: "Impact Value", value: input.impactValue, display_type: "number" });
  attributes.push({ trait_type: "Editions", value: input.editions, display_type: "number" });
  if (region) attributes.push({ trait_type: "Region (approximate)", value: region });
  if (period) attributes.push({ trait_type: "Period", value: period });
  for (const s of sdg) attributes.push({ trait_type: "SDG", value: s });
  for (const e of ebf) attributes.push({ trait_type: "EBF", value: e });
  if (input.easUID) attributes.push({ trait_type: "EAS attestation", value: input.easUID });
  if (v02) for (const i of input.iris ?? []) attributes.push({ trait_type: "IRIS+ metric", value: i });
  attributes.push({
    trait_type: "Methodology",
    value: v02 ? `v0.2 Community layer (${input.tablesVersion})` : `${input.tablesVersion} (platform-assessed, not certified)`,
  });

  return {
    name: input.title,
    description,
    image: input.imageUri || PLACEHOLDER_IMAGE,
    ...(input.externalUrl ? { external_url: input.externalUrl } : {}),
    attributes,
    properties: {
      schema: v02 ? "regen-bazaar/trwi-2" : "regen-bazaar/trwi-1",
      impactValue: input.impactValue,
      editions: input.editions,
      tablesVersion: input.tablesVersion,
      assessment: "platform-assessed (beta)",
      thirdPartyCertified: false,
      frameworks: { sdg, ebf },
      actions: input.actions,
      ...(region ? { region } : {}),
      ...(input.periodStart || input.periodEnd
        ? { period: { start: input.periodStart ?? undefined, end: input.periodEnd ?? undefined } }
        : {}),
      ...(input.easUID ? { easUID: input.easUID } : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(input.creatorSignature ? { creatorSignature: { ...input.creatorSignature, scheme: "eip-4361 personal_sign" as const } } : {}),
      ...(input.validatorSignature ? { validatorSignature: { ...input.validatorSignature, scheme: "eip-4361 personal_sign" as const } } : {}),
      ...(v02
        ? {
            methodologyVersion: "v0.2",
            domainScores,
            ...(input.proofLevel ? { proofLevel: input.proofLevel } : {}),
            iris: input.iris ?? [],
          }
        : {}),
    },
  };
}
