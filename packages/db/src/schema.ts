// Off-chain data model (Postgres / Drizzle). The CHAIN is the source of truth for ownership/sales/
// stakes (indexed separately); this DB holds off-chain app data + the impact pipeline: NGO profiles,
// submissions and their lifecycle (draft -> scored -> pending_verification -> verified -> tokenized),
// validator decisions, off->on-chain links (EAS attestation, tRWI tokenization), and the versioned
// action-weight reference tables that the deterministic IV engine reads.

import {
  pgTable,
  pgEnum,
  uuid,
  text,
  varchar,
  timestamp,
  numeric,
  integer,
  jsonb,
  boolean,
  bigint,
  primaryKey,
  uniqueIndex,
  index,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const impactDomain = pgEnum("impact_domain", [
  "environment",
  "animal_welfare",
  "education",
  "poverty",
  "social",
  "health",
]);

export const submissionStatus = pgEnum("submission_status", [
  "draft",
  "scored",
  "pending_verification",
  "verified",
  "rejected",
  "tokenized",
]);

export const userRole = pgEnum("user_role", ["buyer", "validator", "admin"]);
export const verificationDecision = pgEnum("verification_decision", ["approve", "reject", "request_info"]);

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  walletAddress: varchar("wallet_address", { length: 42 }).notNull().unique(),
  name: text("name").notNull(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  mission: text("mission"),
  country: varchar("country", { length: 2 }),
  region: text("region"),
  website: text("website"),
  verified: boolean("verified").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  walletAddress: varchar("wallet_address", { length: 42 }).notNull().unique(),
  displayName: text("display_name"),
  role: userRole("role").notNull().default("buyer"),
  // Validator accounts (wallet sign-in). Removed accounts are marked, never deleted, so log lines keep their author.
  active: boolean("active").notNull().default(true),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  addedBy: uuid("added_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Server-side sessions: only the SHA-256 fingerprint of the cookie value is stored.
export const validatorSessions = pgTable(
  "validator_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("validator_sessions_user_idx").on(t.userId)],
);

// Creator sign-in sessions ("My impacts", next-version 2.6). Separate from validator sessions on purpose: a
// creator session proves only that the browser controls this payout wallet and never passes a validator check.
// Only the SHA-256 fingerprint of the cookie value is stored. Migration 0013 only adds this.
export const creatorSessions = pgTable(
  "creator_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    wallet: varchar("wallet", { length: 42 }).notNull(), // lowercase
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("creator_sessions_wallet_idx").on(t.wallet)],
);

// One-time sign-in numbers (valid 5 minutes, usable once).
export const authNonces = pgTable("auth_nonces", {
  nonce: varchar("nonce", { length: 64 }).primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

// Append-only log of validator actions. The site has no route that updates or deletes a line.
export const actionLog = pgTable(
  "action_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => users.id),
    actorWallet: varchar("actor_wallet", { length: 42 }), // copy at the moment of the action
    actorName: text("actor_name"), // copy at the moment of the action
    action: varchar("action", { length: 40 }).notNull(),
    objectType: varchar("object_type", { length: 20 }), // impact | listing | partner | validator
    objectId: text("object_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    note: text("note"),
    result: varchar("result", { length: 10 }).notNull().default("done"), // done | failed
    error: text("error"),
    // Team actions that move money or power: the admin's wallet signature { wallet, text, message, signature }.
    signed: jsonb("signed"),
  },
  (t) => [index("action_log_created_idx").on(t.createdAt), index("action_log_actor_idx").on(t.actorId)],
);

export const impactSubmissions = pgTable(
  "impact_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id),
    title: text("title").notNull(),
    description: text("description").notNull(), // NGO free text
    domain: impactDomain("domain"),
    status: submissionStatus("status").notNull().default("draft"),
    extractedActions: jsonb("extracted_actions"), // ExtractedAction[]
    context: jsonb("context"), // ImpactContext (region/density/complexity/period)
    ivResult: jsonb("iv_result"), // full IVResult audit trail
    ivValue: numeric("iv_value", { precision: 30, scale: 4 }), // denormalized for sort/filter
    tablesVersion: varchar("tables_version", { length: 40 }),
    frameworkTags: jsonb("framework_tags"), // { sdg, ebf }
    mediaUris: jsonb("media_uris"), // string[]
    // Network chosen at submission; the report is listed on this chain only (null = legacy, pre-2026-09-25).
    chainId: integer("chain_id"),
    // Methodology v0.2 (null = scored before v0.2, i.e. v0.1; old rows are never rescored).
    methodologyVersion: varchar("methodology_version", { length: 10 }),
    location: jsonb("location"), // { lat, lon, ecosystem, layers } for ESM suggestions
    proofLinks: jsonb("proof_links"), // string[] of public https links given by the NGO
    proofChecks: jsonb("proof_checks"), // AI flags per link + snapshot hash; flags only, never a level
    proofLevel: varchar("proof_level", { length: 2 }), // P0..P4, set by a validator only
    domainScores: jsonb("domain_scores"), // DomainScoreV02[]
    registryDeclaration: jsonb("registry_declaration"), // { standard, serial? }
    // The creator's proof of sending (null = sent before signing was required): the payout wallet that signed,
    // the exact report text sent (never public: it holds the exact place), the Sign-In with Ethereum message naming
    // that text's hash, and the signature.
    submittedBy: varchar("submitted_by", { length: 42 }),
    submitReport: text("submit_report"),
    submitMessage: text("submit_message"),
    submitSignature: varchar("submit_signature", { length: 132 }),
    // "This impact came through <partner>": the creator's claim, part of the signed report. A claim alone attaches
    // nothing: approval also needs the partner's confirmation.
    claimedPartnerId: uuid("claimed_partner_id").references((): AnyPgColumn => partners.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("submission_org_idx").on(t.orgId), index("submission_status_idx").on(t.status)],
);

export const verifications = pgTable("verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => impactSubmissions.id),
  validatorId: uuid("validator_id").references(() => users.id),
  decision: verificationDecision("decision").notNull(),
  note: text("note"),
  // An approval signed by the validator's wallet (null for other decisions, the shared access code, and approvals
  // from before signing was required): the decision text, the wallet, the Sign-In with Ethereum message naming the
  // decision's hash, and the signature.
  signedDecision: text("signed_decision"),
  signedBy: varchar("signed_by", { length: 42 }),
  signMessage: text("sign_message"),
  signature: varchar("signature", { length: 132 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const attestations = pgTable("attestations", {
  id: uuid("id").primaryKey().defaultRandom(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => impactSubmissions.id),
  easUid: varchar("eas_uid", { length: 66 }).notNull().unique(),
  schemaUid: varchar("schema_uid", { length: 66 }),
  attester: varchar("attester", { length: 42 }),
  txHash: varchar("tx_hash", { length: 66 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tokenizations = pgTable("tokenizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => impactSubmissions.id),
  easUid: varchar("eas_uid", { length: 66 }),
  tokenId: numeric("token_id", { precision: 78, scale: 0 }), // on-chain tRWI id (uint256)
  editions: integer("editions"),
  txHash: varchar("tx_hash", { length: 66 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Partner that brings impact to the platform (e.g. DeCleanup) and takes a share of each primary sale.
// The share is signed into the voucher (RegenPrimarySale v2); caps are enforced on-chain and in the voucher route.
export const partners = pgTable("partners", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 120 }).notNull(),
  payoutAddress: varchar("payout_address", { length: 42 }).notNull(),
  feeBps: integer("fee_bps").notNull(), // share of the primary sale price, basis points (<= 1000)
  // False stops new attachments and sales; the voucher and approval routes read it.
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // The public side: only rows with public = true appear on any page.
  slug: varchar("slug", { length: 80 }).unique(),
  kind: varchar("kind", { length: 20 }).notNull().default("introducing"), // verifying | introducing
  status: varchar("status", { length: 20 }).notNull().default("active"), // invited | accepted | active | closed | suspended | ended
  public: boolean("public").notNull().default(false),
  description: text("description"),
  website: text("website"),
  logoPath: varchar("logo_path", { length: 200 }), // a file in the app's public folder
  countries: jsonb("countries").$type<string[]>(),
  checksText: text("checks_text"),
  intro: text("intro"), // longer text for the home block and the single-partner card
  emptyNote: text("empty_note"), // said while nothing of this partner is on sale
  workNoun: varchar("work_noun", { length: 40 }), // what one piece of its work is called, e.g. "cleanup"
  endedAt: timestamp("ended_at", { withTimezone: true }),
  // Who put the partner in its present state (closed, suspended, ended), when, and the reason the partner and its
  // creators read. Null for active partners and for rows written before step 8 (their reason was never stored).
  stateBy: varchar("state_by", { length: 42 }),
  stateByName: text("state_by_name"),
  stateAt: timestamp("state_at", { withTimezone: true }),
  stateReason: text("state_reason"),
  stateSource: varchar("state_source", { length: 10 }), // partner | admin
  // Set by the join page: what the partner's own wallet signed. Null for records made before invitations.
  termsVersion: integer("terms_version"),
  accepted: jsonb("accepted").$type<PartnerAcceptance>(),
  activatedBy: varchar("activated_by", { length: 42 }),
  // An edit of the public page that an admin has not read yet, or one that was refused (kept so the owner can change it).
  pendingProfile: jsonb("pending_profile").$type<PartnerPendingProfile>(),
});

export interface PartnerPendingProfile {
  description: string;
  website: string | null;
  countries: string[];
  checksText: string | null;
  sentBy: string; // wallet
  sentByName: string;
  sentAt: string;
  refused: { by: string | null; at: string; reason: string } | null; // set when an admin refused it
}

export interface PartnerAcceptance {
  wallet: string; // the person's sign-in wallet, lowercase
  name: string;
  at: string;
  payoutWallet: string;
  walletKind: "same" | "other" | "safe";
  termsVersion: number;
  termsHash: string;
  message: string; // Sign-In with Ethereum message whose statement carries the partner, share, wallet and terms
  signature: string;
  walletProof: { message: string; signature: string } | null; // signed by another ordinary payout wallet
}

// One-time invitation links. Only the fingerprint of the link is stored.
export const partnerInvites = pgTable(
  "partner_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    createdBy: varchar("created_by", { length: 42 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: varchar("used_by", { length: 42 }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }), // a newer link replaced this one
  },
  (t) => [index("partner_invites_partner_idx").on(t.partnerId)],
);

// The wallets that may open a partner's cabinet. A removed member keeps its row (removedAt); only a row without
// removedAt gives access, and it is read on every cabinet request.
export const partnerMembers = pgTable(
  "partner_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id),
    wallet: varchar("wallet", { length: 42 }).notNull(), // lowercase
    role: varchar("role", { length: 10 }).notNull(), // owner | member
    name: text("name").notNull(),
    addedBy: varchar("added_by", { length: 42 }), // wallet of who added the row (an admin, later the partner itself)
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("partner_members_active_idx").on(t.partnerId, t.wallet).where(sql`removed_at is null`),
    index("partner_members_wallet_idx").on(t.wallet),
  ],
);

// One email address per person (a wallet), given in the partner cabinet and confirmed by the person (partner-notifications
// 2 and 3). `address` is the confirmed one and the only one mail goes to; `pendingAddress` waits for its link (only the
// link's fingerprint is kept, one use, 24 hours). Personal data: read by its owner and by the sender, never by an admin
// route (admins get "confirmed yes or no"). Removing the address deletes the row. Migration 0028 only adds this table.
export const memberEmails = pgTable("member_emails", {
  id: uuid("id").primaryKey().defaultRandom(),
  wallet: varchar("wallet", { length: 42 }).notNull().unique(), // lowercase
  address: varchar("address", { length: 254 }), // confirmed
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  pendingAddress: varchar("pending_address", { length: 254 }),
  pendingHash: varchar("pending_hash", { length: 64 }), // sha256 of the link's token
  pendingExpiresAt: timestamp("pending_expires_at", { withTimezone: true }),
  pendingSentAt: timestamp("pending_sent_at", { withTimezone: true }),
  notifyClaims: boolean("notify_claims").notNull().default(true), // a creator named the partner
  notifyProfile: boolean("notify_profile").notNull().default(true), // the public page was read
  notifyImpacts: boolean("notify_impacts").notNull().default(true), // a claimed impact was verified, rejected or withdrawn
  hardBounces: integer("hard_bounces").notNull().default(0), // 5xx answers of the mail server to this address; three mark it as not working
  failingAt: timestamp("failing_at", { withTimezone: true }), // set at the third hard failure; cleared when a new address is confirmed
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Messages waiting to be sent by email (partner-notifications 3). No address and no text are stored: both are built by the
// sender when it sends. The only payload is the one-use token of an address confirmation, cleared once the row is sent or
// has ended. Written in the same transaction as the event it reports. Migration 0028 only adds this table.
export const notificationOutbox = pgTable(
  "notification_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: varchar("kind", { length: 40 }).notNull(),
    partnerId: uuid("partner_id"),
    recipientWallet: varchar("recipient_wallet", { length: 42 }).notNull(), // lowercase
    payload: jsonb("payload"),
    state: varchar("state", { length: 10 }).notNull().default("waiting"), // waiting | sent | failed | held
    tries: integer("tries").notNull().default(0),
    lastError: text("last_error"),
    nextTryAt: timestamp("next_try_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    eventId: uuid("event_id"), // the action_log row this notice reports (null for notices made by the page itself)
  },
  (t) => [
    index("notification_outbox_due_idx").on(t.state, t.nextTryAt),
    index("notification_outbox_wallet_idx").on(t.recipientWallet),
    uniqueIndex("notification_outbox_event_idx").on(t.eventId, t.recipientWallet).where(sql`event_id is not null`),
  ],
);

// Where the notice maker stopped reading the action log (one row). The first run starts at "now": history is never mailed.
// The events the notice maker has read. The cursor is only a lower bound (minus a look-back), so an action that commits late
// is still found; this table says which events were already handled. Cleared after two hours.
export const notificationSeen = pgTable("notification_seen", {
  eventId: uuid("event_id").primaryKey(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
});

// Migration 0029 only adds the tables and columns above.
export const notificationCursor = pgTable("notification_cursor", {
  id: varchar("id", { length: 20 }).primaryKey(),
  lastAt: timestamp("last_at", { withTimezone: true }).notNull(),
  lastId: uuid("last_id").notNull(),
});

// The partner's side of an attachment: a member's signed answer, or the record the server read at approval. The latest
// row for the report as it stands now counts (report_signature changes when the creator sends the impact again).
export const partnerConfirmations = pgTable(
  "partner_confirmations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => impactSubmissions.id),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id),
    kind: varchar("kind", { length: 10 }).notNull(), // machine | member
    answer: varchar("answer", { length: 10 }).notNull(), // ours | not_ours
    sourceRef: jsonb("source_ref"), // machine: the record read, e.g. { source, id, ownership }
    memberWallet: varchar("member_wallet", { length: 42 }),
    memberName: text("member_name"),
    reason: text("reason"), // why it is not theirs; shown to the creator and the validator
    signedText: text("signed_text"),
    signature: varchar("signature", { length: 132 }),
    reportSignature: varchar("report_signature", { length: 132 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("partner_confirmations_submission_idx").on(t.submissionId)],
);

// A partner owner's ask that an admin must answer (step 8: to end the partnership). The owner's signed text is kept
// as it was signed; at most one request is open per partner and kind.
export const partnerRequests = pgTable(
  "partner_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id),
    kind: varchar("kind", { length: 10 }).notNull(), // end
    askedBy: varchar("asked_by", { length: 42 }).notNull(), // the owner's wallet, lower case
    askedByName: text("asked_by_name").notNull(),
    reason: text("reason"),
    signedText: text("signed_text").notNull(),
    signature: text("signature").notNull(),
    status: varchar("status", { length: 10 }).notNull().default("open"), // open | done | cancelled
    decidedBy: varchar("decided_by", { length: 42 }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("partner_requests_partner_idx").on(t.partnerId),
    uniqueIndex("partner_requests_open_idx")
      .on(t.partnerId, t.kind)
      .where(sql`${t.status} = 'open'`),
  ],
);

// Payout wallets after the first (step 9). The partner's owner asks, signed; the new wallet proves control as at
// acceptance; an admin confirms; the change starts 48 hours after the ask. Starting it writes partners.payout_address
// ("all": every network without its own row) or stands as the row for one network. Impacts already approved keep the
// wallet written into them (listings.partner_payout); only impacts approved after it use the new one.
export const partnerWallets = pgTable(
  "partner_wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partners.id),
    network: varchar("network", { length: 30 }).notNull().default("all"), // "all" or a network key
    address: varchar("address", { length: 42 }).notNull(), // lower case
    previousAddress: varchar("previous_address", { length: 42 }), // what it replaced when it started
    kind: varchar("kind", { length: 10 }).notNull(), // same | other | safe
    status: varchar("status", { length: 10 }).notNull().default("pending"), // pending | confirmed | applied | replaced | declined | cancelled
    askedBy: varchar("asked_by", { length: 42 }).notNull(),
    askedByName: text("asked_by_name").notNull(),
    signed: jsonb("signed").notNull(), // { statement, message, signature } of the owner's wallet
    walletProof: jsonb("wallet_proof"), // { message, signature } of another ordinary payout wallet
    confirmedBy: varchar("confirmed_by", { length: 42 }),
    confirmedByName: text("confirmed_by_name"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    validFrom: timestamp("valid_from", { withTimezone: true }), // set at confirmation: never before 48 hours after the ask
    closedBy: varchar("closed_by", { length: 42 }), // who declined or cancelled
    closedByName: text("closed_by_name"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedReason: text("closed_reason"),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("partner_wallets_partner_idx").on(t.partnerId),
    uniqueIndex("partner_wallets_open_idx")
      .on(t.partnerId, t.network)
      .where(sql`${t.status} in ('pending', 'confirmed')`),
  ],
);

// A request to become a partner (partner programme step 7). It creates no partner record: an admin does, by inviting.
// The contact is read by admins only.
export const partnerApplications = pgTable(
  "partner_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    wallet: varchar("wallet", { length: 42 }).notNull(), // the signed-in applicant, lower case
    name: text("name").notNull(),
    website: text("website").notNull(),
    contact: text("contact").notNull(),
    domains: jsonb("domains").notNull(), // string[]
    whoDoes: text("who_does").notNull(),
    countries: text("countries").notNull(),
    volume: text("volume").notNull(),
    recordUrl: text("record_url").notNull(),
    recordCheck: text("record_check").notNull(),
    status: varchar("status", { length: 10 }).notNull().default("new"), // new | in_review | declined | offered
    decidedBy: varchar("decided_by", { length: 42 }), // the admin reading it, then the one who answered
    decidedByName: text("decided_by_name"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    reason: text("reason"), // why it was declined; the applicant reads it
    partnerId: uuid("partner_id").references(() => partners.id), // the record the invitation made
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("partner_applications_wallet_idx").on(t.wallet),
    uniqueIndex("partner_applications_open_idx")
      .on(t.wallet)
      .where(sql`${t.status} in ('new', 'in_review')`),
  ],
);

// Off-chain primary listing for a v2 "impact collection": registered at approve-time (no mint), an
// EIP-712 voucher is signed on demand from these fields, and the buyer lazily mints on redeem.
export const listings = pgTable("listings", {
  id: uuid("id").primaryKey().defaultRandom(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => impactSubmissions.id),
  chainId: integer("chain_id").notNull().default(11142220), // network the listing is attested/sold on
  tokenId: numeric("token_id", { precision: 78, scale: 0 }).notNull(), // on-chain tRWI id (unique per chain)
  totalIvWei: numeric("total_iv_wei", { precision: 78, scale: 0 }).notNull(), // IV * 1e18
  maxEditions: integer("max_editions").notNull(),
  pricePerEdition: numeric("price_per_edition", { precision: 78, scale: 0 }).notNull(), // currency smallest unit
  currency: varchar("currency", { length: 42 }).notNull(), // 0x000..0 = native CELO
  beneficiary: varchar("beneficiary", { length: 42 }).notNull(), // NGO payout
  easUid: varchar("eas_uid", { length: 66 }).notNull(),
  metadataUri: text("metadata_uri").notNull(),
  priceUsd: numeric("price_usd", { precision: 30, scale: 4 }), // v0.2 total price in USD (null = v0.1 listing)
  priceModelVersion: varchar("price_model_version", { length: 40 }),
  partnerId: uuid("partner_id").references(() => partners.id), // null = no partner share
  // The partner wallet this impact was approved with (revision 4: the one in its attestation). Vouchers sign this,
  // never the partner row's current address; null only on rows written before the column existed.
  partnerPayout: varchar("partner_payout", { length: 42 }),
  nonce: integer("nonce").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // Contract generation the listing was attested and is sold on: 3 = today's contracts, 4 = revision 4.
  contractGeneration: integer("contract_generation").notNull().default(3),
  // False claim withdrawn by an admin (revision 4): the listing is closed and shown as withdrawn.
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  withdrawnReason: text("withdrawn_reason"),
  // Edition limit (site rule): first sale seen by the site, and an admin's manual lift.
  firstSaleAt: timestamp("first_sale_at", { withTimezone: true }),
  editionLimitLiftedAt: timestamp("edition_limit_lifted_at", { withTimezone: true }),
  editionLimitLiftedBy: uuid("edition_limit_lifted_by").references(() => users.id),
  // "Stop sales" by the creator (site pause, next-version 2.7 row 6). Set together with active = false; only a
  // pause the creator made can be resumed by the creator. Any pause by a validator or an admin clears it.
  pausedByCreatorAt: timestamp("paused_by_creator_at", { withTimezone: true }),
  // Sales paused because a validator filed a withdrawal request (active = false is set with it, only if the listing was
  // on sale). A rejected request puts the sale back, unless the creator paused it too (pausedByCreatorAt).
  pausedByRequestAt: timestamp("paused_by_request_at", { withTimezone: true }),
  // Generation 5: the sale terms written into the attestation, kept here as they were attested (a voucher signs these,
  // never a live partner row). Null on earlier generations. tokenId is the attestation UID as a decimal number.
  minPriceUsd: numeric("min_price_usd", { precision: 78, scale: 0 }), // per edition, 6 decimals
  partnerFeeBps: integer("partner_fee_bps"),
  royaltyBps: integer("royalty_bps"),
  resaleFeeBps: integer("resale_fee_bps"),
  resalePartnerBps: integer("resale_partner_bps"),
  onSaleFrom: timestamp("on_sale_from", { withTimezone: true }), // attestation time + 24 hours
}, (t) => [uniqueIndex("listings_chain_token_idx").on(t.chainId, t.tokenId)]);

// Generation 5: every attestation the site made, written the moment it exists and before its listing, so a retry of an
// approval whose listing failed reuses it instead of making a second one. `terms` holds exactly what was attested.
export const impactAttestations = pgTable(
  "impact_attestations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => impactSubmissions.id),
    chainId: integer("chain_id").notNull(),
    easUid: varchar("eas_uid", { length: 66 }).notNull(),
    txHash: varchar("tx_hash", { length: 66 }).notNull(),
    attestedAt: timestamp("attested_at", { withTimezone: true }).notNull(),
    terms: jsonb("terms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("impact_attestations_uid_idx").on(t.chainId, t.easUid), index("impact_attestations_submission_idx").on(t.submissionId, t.chainId)],
);

// Generation 5: one claim on an impact while its attestation is being made. The partial unique index lets exactly one
// approval hold a claim at a time (two web copies included). `intent` = nothing is on the chain yet (the lease frees it
// after a crash); `sent` = the signed transaction (hash and raw bytes) is saved before it is broadcast, so a retry looks
// the hash up and reuses its record instead of making a second one; `done` and `failed` free the impact again.
export const attestationClaims = pgTable(
  "attestation_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => impactSubmissions.id),
    chainId: integer("chain_id").notNull(),
    status: varchar("status", { length: 8 }).notNull(), // intent | sent | done | failed
    txHash: varchar("tx_hash", { length: 66 }),
    rawTx: text("raw_tx"),
    terms: jsonb("terms").notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("attestation_claims_open_idx").on(t.submissionId, t.chainId).where(sql`${t.status} in ('intent', 'sent')`)],
);

// A validator's request to withdraw a false claim; only an admin decides. Rows are never deleted.
export const withdrawalRequests = pgTable(
  "withdrawal_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    listingId: uuid("listing_id")
      .notNull()
      .references(() => listings.id),
    requestedBy: uuid("requested_by").references(() => users.id), // null = shared access code
    requestedWallet: varchar("requested_wallet", { length: 42 }),
    reason: text("reason").notNull(),
    status: varchar("status", { length: 10 }).notNull().default("open"), // open | approving | approved | rejected
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    withdrawTx: varchar("withdraw_tx", { length: 66 }), // TRWIV4.withdraw
    revokeTx: varchar("revoke_tx", { length: 66 }), // EAS revoke
    // Exclusive claim of one approval attempt (lease): only its holder runs chain steps and finalises.
    claimToken: uuid("claim_token"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("withdrawal_requests_listing_idx").on(t.listingId),
    // at most one open request per listing, even when two validators file at the same moment
    uniqueIndex("withdrawal_requests_one_open_idx").on(t.listingId).where(sql`status in ('open', 'approving')`),
  ],
);

// Every DeCleanup cleanup ever used on Regen Bazaar (a partner's record read from its own chain). One cleanup is in
// at most one impact, forever: a row never leaves the table, whatever happens to the listing. Private: the snapshot
// holds the exact place. Migration 0018 only adds this table and `external_cleanup_photos`.
export const externalCleanups = pgTable(
  "external_cleanups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: varchar("source", { length: 40 }).notNull(), // reader and contract, e.g. celo-submission-v1
    chainId: integer("chain_id").notNull(), // chain the cleanup is recorded on (not the sale network)
    contract: varchar("contract", { length: 42 }).notNull(), // lowercase
    submissionId: numeric("submission_id", { precision: 78, scale: 0 }).notNull(), // the cleanup's id on that contract
    state: varchar("state", { length: 12 }).notNull().default("reserved"), // reserved | listed | sold | withdrawn | voided | duplicate
    impactId: uuid("impact_id").references(() => impactSubmissions.id), // null for a duplicate
    submitter: varchar("submitter", { length: 42 }).notNull(), // lowercase, may be a smart wallet
    ownerWallet: varchar("owner_wallet", { length: 42 }), // lowercase: the wallet that proved it owns the submitter
    photoCids: jsonb("photo_cids").notNull(), // string[], normalised
    snapshot: jsonb("snapshot").notNull(), // the record as read, with its schemaVersion
    readAt: timestamp("read_at", { withTimezone: true }).notNull(),
    duplicateOf: uuid("duplicate_of"), // the row that already holds one of the photos
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("external_cleanups_key_idx").on(t.source, t.chainId, t.contract, t.submissionId),
    index("external_cleanups_impact_idx").on(t.impactId),
  ],
);

// One row per photo of a registered cleanup. The primary key is what refuses the same photo a second time, from any
// source and in any state, also when two approvals run at the same moment.
export const externalCleanupPhotos = pgTable("external_cleanup_photos", {
  cid: varchar("cid", { length: 128 }).primaryKey(),
  cleanupId: uuid("cleanup_id")
    .notNull()
    .references(() => externalCleanups.id),
});

// ---- Validator workspace (release 1). All private, validators only: separate from impact_submissions because
// that table is served whole by a public address. Migration 0008 only adds these tables.

// One line per AI call (per provider attempt): which job, who answered, size, time, result or error.
export const aiRuns = pgTable(
  "ai_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    submissionId: uuid("submission_id").references(() => impactSubmissions.id), // null = no report yet (e.g. refused at moderation)
    job: varchar("job", { length: 30 }).notNull(), // moderation | extract_actions | page_facts
    provider: varchar("provider", { length: 20 }).notNull(), // anthropic | openai-compatible
    model: varchar("model", { length: 120 }).notNull(),
    instructionVersion: varchar("instruction_version", { length: 30 }).notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    durationMs: integer("duration_ms").notNull(),
    ok: boolean("ok").notNull(),
    error: text("error"),
    output: jsonb("output"), // what the model returned, before our filters; never public
  },
  (t) => [index("ai_runs_submission_idx").on(t.submissionId), index("ai_runs_created_idx").on(t.createdAt)],
);

// One fetched proof or photo link per impact: fingerprint, visible text, the facts read from it, which reader answered.
export const proofPages = pgTable(
  "proof_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => impactSubmissions.id),
    kind: varchar("kind", { length: 10 }).notNull(), // proof | photo
    url: text("url").notNull(),
    finalUrl: text("final_url"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    httpStatus: integer("http_status"),
    contentType: varchar("content_type", { length: 100 }),
    sha256: varchar("sha256", { length: 64 }),
    bytes: integer("bytes"),
    truncated: boolean("truncated").notNull().default(false),
    pageText: text("page_text"), // up to 20,000 characters; emptied when the impact is rejected
    facts: jsonb("facts"), // dates, numbers, places read from the page
    reader: varchar("reader", { length: 10 }).notNull().default("none"), // ai | pattern | none
    error: text("error"),
  },
  (t) => [uniqueIndex("proof_pages_submission_url_idx").on(t.submissionId, t.url)],
);

// Per impact: review state, who opened it last, place names typed by a validator, state of the automatic proof fetch.
export const reviewState = pgTable("review_state", {
  submissionId: uuid("submission_id")
    .primaryKey()
    .references(() => impactSubmissions.id),
  state: varchar("state", { length: 20 }).notNull().default("waiting"), // waiting (later: second look, waiting for the creator)
  openedBy: uuid("opened_by").references(() => users.id),
  openedByName: text("opened_by_name"), // copy at the moment of opening
  openedAt: timestamp("opened_at", { withTimezone: true }),
  placeNames: jsonb("place_names").notNull().default(sql`'[]'::jsonb`), // string[], typed by a validator
  proofStatus: varchar("proof_status", { length: 10 }).notNull().default("none"), // none | running | done
  proofStartedAt: timestamp("proof_started_at", { withTimezone: true }),
  proofFinishedAt: timestamp("proof_finished_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Internal notes between validators. Only added, never edited or deleted. Never shown publicly.
export const reviewNotes = pgTable(
  "review_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => impactSubmissions.id),
    authorId: uuid("author_id").references(() => users.id), // null = shared access code
    authorName: text("author_name"), // copy at the moment of writing
    authorWallet: varchar("author_wallet", { length: 42 }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("review_notes_submission_idx").on(t.submissionId)],
);

// A validator's unfinished review of one impact (next version, 2.1): ticks, chosen level, public reason, team note.
// One per validator and impact; private (the author and admins). Removed when a decision is made on the impact,
// or after 90 days. Never public, never on the chain. Migration 0011 only adds this table.
export const reviewDrafts = pgTable(
  "review_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => impactSubmissions.id),
    validatorId: uuid("validator_id")
      .notNull()
      .references(() => users.id),
    content: jsonb("content").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("review_drafts_submission_validator_idx").on(t.submissionId, t.validatorId)],
);

// Photos from creators (next version, 2.2). One row per photo. A photo starts in a holding area, tied to the
// number of a draft that only the creator's browser knows; on submit it is attached to the impact. The original
// file is private (validators only); the public copy is smaller and carries no camera data, and is served only
// after a validator approved the impact and while the photo is not hidden. Migration 0010 only adds this table.
export const media = pgTable(
  "media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    submissionId: uuid("submission_id").references(() => impactSubmissions.id), // null while in the holding area
    holdingId: varchar("holding_id", { length: 64 }), // the draft's number; null once attached
    originalFile: text("original_file").notNull(), // names we choose, never the uploaded name
    publicFile: text("public_file").notNull(),
    mime: varchar("mime", { length: 40 }).notNull(),
    bytes: integer("bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    // Read from the file by code, kept privately as evidence.
    takenAt: timestamp("taken_at", { withTimezone: true }),
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lon: numeric("lon", { precision: 9, scale: 6 }),
    device: text("device"),
    isCover: boolean("is_cover").notNull().default(false),
    position: integer("position").notNull().default(0),
    consent: boolean("consent").notNull().default(false), // the creator confirmed they may publish the photos
    hidden: boolean("hidden").notNull().default(false),
    hiddenBy: text("hidden_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("media_submission_idx").on(t.submissionId), index("media_holding_idx").on(t.holdingId)],
);

// ---- Purchase record (gamification v1). Filled by the purchase record job from the chain; nothing here is
// user input, and all three tables can be emptied and rebuilt from the chain. Migration 0009 only adds them.

// One row per on-chain event: edition bought (sale contract), transferred (token contract, mint and burn
// included) or retired (token contract). Addresses are stored lowercase.
export const editionEvents = pgTable(
  "edition_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chainId: integer("chain_id").notNull(),
    contract: varchar("contract", { length: 42 }).notNull(), // contract that emitted the event
    tokenContract: varchar("token_contract", { length: 42 }).notNull(), // tRWI contract the editions belong to
    kind: varchar("kind", { length: 12 }).notNull(), // bought | transferred | retired
    tokenId: numeric("token_id", { precision: 78, scale: 0 }).notNull(),
    amount: numeric("amount", { precision: 78, scale: 0 }).notNull(), // editions
    wallet: varchar("wallet", { length: 42 }), // bought: who received the editions; retired: the holder
    fromAddress: varchar("from_address", { length: 42 }), // transferred only (zero address = mint)
    toAddress: varchar("to_address", { length: 42 }), // transferred only (zero address = burn)
    payer: varchar("payer", { length: 42 }), // bought only
    currency: varchar("currency", { length: 42 }), // bought only (zero address = native coin)
    totalPaid: numeric("total_paid", { precision: 78, scale: 0 }), // bought only, smallest unit of the currency
    // bought only: the partner paid inside the purchase and its amount ("0" = no partner share). A null amount on a
    // bought row means it was recorded before these columns existed; the job reads it again.
    partnerWallet: varchar("partner_wallet", { length: 42 }),
    partnerPaid: numeric("partner_paid", { precision: 78, scale: 0 }),
    statementId: numeric("statement_id", { precision: 78, scale: 0 }), // retired on revision 4 only
    inNameOf: text("in_name_of"), // retired on revision 4 only; public on the chain
    blockNumber: bigint("block_number", { mode: "number" }).notNull(),
    blockTime: timestamp("block_time", { withTimezone: true }).notNull(),
    txHash: varchar("tx_hash", { length: 66 }).notNull(),
    logIndex: integer("log_index").notNull(),
    batchIndex: integer("batch_index").notNull().default(0), // position inside a batch transfer
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // the same event read twice is stored once
    uniqueIndex("edition_events_log_idx").on(t.chainId, t.txHash, t.logIndex, t.batchIndex),
    index("edition_events_wallet_idx").on(t.wallet),
    index("edition_events_token_idx").on(t.chainId, t.tokenContract, t.tokenId),
  ],
);

// Recalculated from edition_events: what each wallet holds and has retired of each tRWI.
export const holdings = pgTable(
  "holdings",
  {
    chainId: integer("chain_id").notNull(),
    tokenContract: varchar("token_contract", { length: 42 }).notNull(),
    tokenId: numeric("token_id", { precision: 78, scale: 0 }).notNull(),
    wallet: varchar("wallet", { length: 42 }).notNull(),
    editionsHeld: numeric("editions_held", { precision: 78, scale: 0 }).notNull().default("0"),
    editionsRetired: numeric("editions_retired", { precision: 78, scale: 0 }).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.chainId, t.tokenContract, t.tokenId, t.wallet] }), index("holdings_wallet_idx").on(t.wallet)],
);

// Last block the job has read, per contract (a contract added later starts from its own first block).
export const recordCursors = pgTable(
  "record_cursors",
  {
    chainId: integer("chain_id").notNull(),
    contract: varchar("contract", { length: 42 }).notNull(),
    lastBlock: bigint("last_block", { mode: "number" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(), // last successful read
  },
  (t) => [primaryKey({ columns: [t.chainId, t.contract] })],
);

// Generation 5: the withdrawn and reinstated marks the token contract emits, by attestation UID. Filled by the
// purchase record job; the listing's withdrawn state follows the latest mark. Can be emptied and rebuilt from the chain.
export const impactMarks = pgTable(
  "impact_marks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chainId: integer("chain_id").notNull(),
    tokenContract: varchar("token_contract", { length: 42 }).notNull(),
    easUid: varchar("eas_uid", { length: 66 }).notNull(),
    kind: varchar("kind", { length: 12 }).notNull(), // withdrawn | reinstated
    reasonUri: text("reason_uri"), // withdrawn only
    byAddress: varchar("by_address", { length: 42 }).notNull(),
    blockNumber: bigint("block_number", { mode: "number" }).notNull(),
    blockTime: timestamp("block_time", { withTimezone: true }).notNull(),
    txHash: varchar("tx_hash", { length: 66 }).notNull(),
    logIndex: integer("log_index").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("impact_marks_log_idx").on(t.chainId, t.txHash, t.logIndex), index("impact_marks_uid_idx").on(t.chainId, t.easUid)],
);

// Shared fixed-window counters for rate limits (two web copies take turns, so a count in memory is not enough).
// Old windows are deleted by the limiter itself; nothing here is worth keeping.
export const rateHits = pgTable(
  "rate_hits",
  {
    key: varchar("key", { length: 200 }).notNull(),
    windowStart: bigint("window_start", { mode: "number" }).notNull(), // window start, ms since 1970
    hits: integer("hits").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

// The sales switch: one row per network that was ever set by an admin (closed | team | open). No row = the default for the
// network (open on test networks, closed on main networks). Read by the voucher route on every call.
export const networkSales = pgTable("network_sales", {
  chainId: integer("chain_id").primaryKey(),
  state: varchar("state", { length: 8 }).notNull(),
  note: text("note"),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Wallets on the official US sanctions list (OFAC SDN file), lower case. Replaced as a whole once a day by the recorder job.
export const sanctionedAddresses = pgTable("sanctioned_addresses", {
  address: varchar("address", { length: 42 }).primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row: when the list was last loaded well, and how the last attempt went. A failed attempt never touches the list.
export const sanctionsMeta = pgTable("sanctions_meta", {
  id: integer("id").primaryKey(),
  loadedAt: timestamp("loaded_at", { withTimezone: true }),
  addressCount: integer("address_count"),
  listBytes: integer("list_bytes"),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastError: text("last_error"),
});

// DEPRECATED: not read by the engine (weights live in packages/impact-engine tables, versioned in code).
// Kept so existing databases need no destructive migration.
export const actionWeights = pgTable(
  "action_weights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    version: varchar("version", { length: 40 }).notNull(),
    actionType: varchar("action_type", { length: 60 }).notNull(),
    aw: numeric("aw", { precision: 12, scale: 4 }).notNull(),
    domain: impactDomain("domain").notNull(),
    unit: varchar("unit", { length: 30 }).notNull(),
    sdg: jsonb("sdg").notNull(), // string[]
    ebf: jsonb("ebf"), // string[] (environment only)
    active: boolean("active").notNull().default(true),
  },
  (t) => [uniqueIndex("aw_version_type_idx").on(t.version, t.actionType)],
);

// Buyers who chose to be listed on the boards (gamification 2.5). One row per wallet, added when the buyer signs a
// message with that wallet and picks a display name; deleted when they leave. Public pages show the name only,
// never the wallet. `sessionHash` is the fingerprint of the cookie of the browser that last signed (manage, leave).
// The migration only adds this table and `feedback`.
export const buyerProfiles = pgTable(
  "buyer_profiles",
  {
    wallet: varchar("wallet", { length: 42 }).primaryKey(), // lowercase
    displayName: varchar("display_name", { length: 24 }).notNull(),
    nameKey: varchar("name_key", { length: 24 }).notNull(), // lowercase, for uniqueness and the profile address
    sessionHash: varchar("session_hash", { length: 64 }),
    sessionExpiresAt: timestamp("session_expires_at", { withTimezone: true }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("buyer_profiles_name_key_idx").on(t.nameKey)],
);

// Feedback from the "Where did you get stuck?" form (next-version 2.7 row 10). Private: read by admins only.
// It holds what the person typed, the page they were on and the time. No wallet address is stored.
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    topic: varchar("topic", { length: 20 }).notNull(),
    text: text("text").notNull(),
    page: varchar("page", { length: 200 }).notNull(),
    network: varchar("network", { length: 40 }),
    contact: varchar("contact", { length: 200 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feedback_created_idx").on(t.createdAt)],
);
