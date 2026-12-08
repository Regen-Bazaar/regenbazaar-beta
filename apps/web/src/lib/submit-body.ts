// The body of "Send for verification" (POST /api/submissions) and of "Edit and send again"
// (POST /api/submissions/<id>/edit), checked the same way for both.
import {
  parseContextV02,
  parseCost,
  parseDomain,
  parseLocation,
  parseProofLinks,
  parseRegistry,
} from "@rb/pipeline";
import { isAddress } from "viem";
import { galleryLinks } from "./tokenize/links";
import { parsePhotoAttach } from "./media";
import { isUuid } from "./uuid";

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 5000;
const MAX_MEDIA = 5;

type Ok<T> = T extends { ok: true; value: infer V } ? V : never;

export interface SubmitBody {
  title: string;
  description: string;
  payoutWallet: string; // "" when not given
  orgName: string;
  domain: Ok<ReturnType<typeof parseDomain>>;
  context: Ok<ReturnType<typeof parseContextV02>>;
  location: Ok<ReturnType<typeof parseLocation>>;
  proofLinks: string[];
  registry: Ok<ReturnType<typeof parseRegistry>>;
  cost: Ok<ReturnType<typeof parseCost>>;
  photos: Ok<ReturnType<typeof parsePhotoAttach>>;
  mediaUris: string[];
  actions: unknown[] | undefined;
  claimedPartnerId: string | null; // whether it can be claimed is checked against the database by the caller
}

export type SubmitBodyCheck = { ok: true; value: SubmitBody } | { ok: false; error: string };

export function parseSubmitBody(body: Record<string, unknown>): SubmitBodyCheck {
  if (typeof body.title !== "string" || typeof body.description !== "string") return { ok: false, error: "title and description are required" };
  // Caps keep LLM cost and prompt size bounded.
  const title = body.title.trim().slice(0, MAX_TITLE);
  const description = body.description.trim();
  if (!title || !description) return { ok: false, error: "title and description are required" };
  if (description.length > MAX_DESCRIPTION) return { ok: false, error: `description is limited to ${MAX_DESCRIPTION} characters` };
  const payoutWallet = typeof body.payoutWallet === "string" ? body.payoutWallet.trim() : "";
  const orgName = typeof body.orgName === "string" ? body.orgName.trim().slice(0, 100) : "";
  if (payoutWallet && !isAddress(payoutWallet)) return { ok: false, error: "payout wallet is not a valid EVM address" };
  if (payoutWallet && !orgName) return { ok: false, error: "organisation name is required with a payout wallet" };
  // Domain and scoring context must match the engine's tables; unknown values used to crash scoring (500).
  const domain = parseDomain(body.domain);
  if (!domain.ok) return domain;
  const context = parseContextV02(body.context);
  if (!context.ok) return context;
  const location = parseLocation(body.location);
  if (!location.ok) return location;
  const proofLinks = parseProofLinks(body.proofLinks);
  if (!proofLinks.ok) return proofLinks;
  const registry = parseRegistry(body.registry);
  if (!registry.ok) return registry;
  const cost = parseCost(body.cost);
  if (!cost.ok) return cost;
  // Photos uploaded while drafting wait in a holding area; here they are only named, to be attached after scoring.
  const photos = parsePhotoAttach(body.photos);
  if (!photos.ok) return photos;

  const claimed = body.claimedPartnerId ?? null;
  if (claimed !== null && !(typeof claimed === "string" && isUuid(claimed))) return { ok: false, error: "the partner is not valid" };

  // Evidence links: plain http(s) URLs only (rendered as links, never embedded).
  const givenMedia = Array.isArray(body.mediaUris)
    ? (body.mediaUris as unknown[])
        .filter((u): u is string => typeof u === "string" && /^https?:\/\/\S{3,300}$/i.test(u.trim()))
        .map((u) => u.trim())
        .slice(0, MAX_MEDIA)
    : [];
  // The form sends one list. Without a separate media list, links to photo and video pages among the proof links
  // fill the gallery; every link still goes through the proof checks.
  const mediaUris = body.mediaUris === undefined ? galleryLinks(proofLinks.value).slice(0, MAX_MEDIA) : givenMedia;
  return {
    ok: true,
    value: {
      title,
      description,
      payoutWallet,
      orgName,
      domain: domain.value,
      context: context.value,
      location: location.value,
      proofLinks: proofLinks.value,
      registry: registry.value,
      cost: cost.value,
      photos: photos.value,
      mediaUris,
      actions: Array.isArray(body.actions) ? (body.actions as unknown[]).slice(0, 40) : undefined,
      claimedPartnerId: claimed === null ? null : claimed.toLowerCase(),
    },
  };
}
