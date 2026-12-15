// Public roadmap: single source for the /roadmap page and docs/ROADMAP.md (scripts/roadmap-md.ts renders it).
// Content approved by the owner 28.11.2026 (round 13), statuses updated 07.12.2026.
// Rules: done items carry a month; future items carry no dates, order only. No token mechanics, no traction claims.
import type { IconName } from "../components/ui/Icon";

export const ROADMAP_INTRO =
  "What is built, what is in work and what comes after, in order. Everything today runs on test networks.";

export interface DoneItem {
  icon: IconName;
  title: string;
  note: string;
}
export interface DoneGroup {
  when: string;
  year?: string;
  items: DoneItem[];
}

// 1 = done, 2 = in work, 0 = not started
export type StepState = 0 | 1 | 2;
export interface Step {
  state: StepState;
  text: string;
}
export interface NowPhase {
  id: string;
  icon: IconName;
  title: string;
  state: string;
  steps: Step[];
}
export interface AheadPhase {
  id: string;
  icon: IconName;
  title: string;
  goal: string;
  /** Every step; the first `preview` are shown, the rest sit behind "All N steps". */
  steps: string[];
  preview: number;
}

export const DONE: DoneGroup[] = [
  { when: "Before", year: "the platform", items: [{ icon: "users", title: "Two pilots with single organisations", note: "Clean Phangan beach cleanups, EcoThailand mangrove restoration" }] },
  { when: "2025", items: [{ icon: "doc", title: "Litepaper, first MVP, contract prototypes", note: "Gitcoin GG23, Celo Proof of Ship" }] },
  { when: "Jun", year: "2026", items: [{ icon: "ruler", title: "Current version, built on the 2025 prototypes", note: "Scoring engine, lazy-mint contracts, first purchases on a test network" }] },
  {
    when: "Sep",
    year: "2026",
    items: [
      { icon: "globe", title: "Public beta on three test networks", note: "Each impact is listed on one network only" },
      { icon: "book", title: "Methodology v0.2", note: "Physical units, a published card for every weight, scores per area" },
      { icon: "shield", title: "Proof levels set by a validator", note: "Links saved as a dated copy, checked for dates, numbers and place" },
    ],
  },
  {
    when: "Oct",
    year: "2026",
    items: [
      { icon: "wallet", title: "Price from Impact Value and proof level", note: "Declared costs only as a capped coefficient" },
      { icon: "share", title: "Partner share", note: "A partner is paid in the same transaction as the impact creator" },
      { icon: "grid", title: "Buyer page, guide, picture for every tRWI", note: "Holdings and retire in one place" },
    ],
  },
  {
    when: "Nov",
    year: "2026",
    items: [
      { icon: "sign", title: "Personal validator accounts", note: "Wallet sign-in, roles, a log of every decision" },
      { icon: "list", title: "Validator workspace, release 1", note: "Queue, impact page, impact creator history, private notes" },
      { icon: "trophy", title: "Ranks per impact area", note: "Buy, own, retire wording; newest first in the marketplace" },
    ],
  },
  {
    when: "Dec",
    year: "2026",
    items: [
      { icon: "spark", title: "New look for the app and the home site", note: "Marketplace, impact page, tokenize, validator cabinet, profiles, boards, photos from impact creators" },
      { icon: "user", title: "My impacts, levels, badges and map", note: "Impact creator sign-in and drafts, streaks, share pictures, every impact on its place" },
      { icon: "token", title: "New sale contract on two test networks", note: "Edition limit for new impact creators, USDC on Arbitrum Sepolia and Celo Sepolia" },
      { icon: "wallet", title: "Sign in by email or Google", note: "A wallet is made for people who have none" },
      { icon: "shield", title: "Withdrawal of a false claim", note: "Sales pause, a second admin decides; Arbitrum Sepolia and Celo Sepolia" },
      { icon: "seal", title: "Public statement for every retirement", note: "How many editions of which impact, and when, as the chain records it" },
      { icon: "check", title: "List one DeCleanup cleanup", note: "Its approval is read from the chain, and a cleanup is listed once" },
    ],
  },
];

export const NOW: NowPhase[] = [
  {
    id: "beta",
    icon: "users",
    title: "Public beta and feedback",
    state: "Running since Sep 2026 on three test networks.",
    steps: [
      { state: 2, text: "Open testing on three test networks" },
      { state: 0, text: "Fix every step where testers get stuck" },
      { state: 0, text: "Publish what we learned and changed" },
    ],
  },
  {
    id: "validators-tools",
    icon: "shield",
    title: "Validator tools",
    state: "Accounts, workspace and withdrawal are live. AI reading comes next.",
    steps: [
      { state: 1, text: "Personal accounts and workspace" },
      { state: 0, text: "AI reading: summary, evidence table, suggested level; the validator decides" },
      { state: 1, text: "Withdrawal of a false claim, on Arbitrum and Celo" },
      { state: 0, text: "Questions to the impact creator" },
    ],
  },
  {
    id: "contracts",
    icon: "tool",
    title: "Contracts and standard stablecoins",
    state: "Live on Arbitrum Sepolia and Celo Sepolia. Robinhood Chain is next.",
    steps: [
      { state: 1, text: "Edition limit for new impact creators: 25 of 100 until proof level 2" },
      { state: 1, text: "Payment in USDC on Arbitrum and Celo" },
      { state: 0, text: "Robinhood Chain: decided in December" },
    ],
  },
];

export const NEXT: AheadPhase[] = [
  {
    id: "trust",
    icon: "seal",
    title: "Trust",
    goal: "A buyer can rely on Impact Value, and the same work cannot be sold twice.",
    preview: 3,
    steps: [
      "Second-party confirmation for proof level 3",
      "Site sensitivity read from open maps",
      "Similarity checks across all impacts and other registries",
      "Calibrated rate per Impact Value point and cost cap",
      "Versioned scoring",
      "Review of the weights by independent experts, with open comments",
      "Follow-up check of the same site after 12 and 36 months",
    ],
  },
  {
    id: "creators",
    icon: "user",
    title: "Joining without crypto",
    goal: "Any organisation, community or person joins in minutes without knowing what a wallet is.",
    preview: 3,
    steps: [
      "Sign in with Telegram",
      "Teams with roles",
      "Payout options without crypto",
      "Proof of control before payout changes",
      "Editing a profile: mission, country, website",
      "DeCleanup: list a bundle of 10 or more verified cleanups",
    ],
  },
];

export const LATER: AheadPhase[] = [
  {
    id: "buyers",
    icon: "wallet",
    title: "Buyers and AI agents",
    goal: "Buying impact is as easy as a card payment.",
    preview: 0,
    steps: [
      "Card payment, gasless checkout, mobile wallets",
      "History as CSV or PDF",
      "Resale market (2.5% impact creator, 2.5% platform, 2.5% partner)",
      "Purchase API for AI agents",
    ],
  },
  {
    id: "network",
    icon: "users",
    title: "Validator network",
    goal: "Verification moves from our team to an open, accountable community.",
    preview: 0,
    steps: [
      "Validator sign-up and training",
      "Public track record",
      "Several independent validators per impact",
      "Reputation and consequences for false approvals",
      "Appeals",
      "Rewards: model to be designed",
      "Community say over methodology changes",
    ],
  },
  {
    id: "mainnet",
    icon: "flag",
    title: "Mainnet",
    goal: "Real money, with the safeguards it needs.",
    preview: 0,
    steps: [
      "Our own security review of the final code, with open-source tools",
      "Admin roles on a multisig with a timelock",
      "Legal review, terms and privacy policy",
      "Sanctions screening",
      "Checkout only in regulated stablecoins issued natively on each network",
      "Launch with pilot partners first",
    ],
  },
];

export const PART2 = {
  note: "Its own approach and standards. Designed when part 1 is on mainnet.",
  items: ["Company portal", "Invoices", "Accredited third-party verification", "Reports for sustainability teams", "Proof-only collections", "Rank for companies"],
};

export const EXPLORING: { icon: IconName; text: string }[] = [
  { icon: "spark", text: "AI helper for impact creators and buyers across the site" },
  { icon: "wallet", text: "Lending to organisations and communities, tied to measured impact" },
  { icon: "link", text: "Working with other on-chain impact registries" },
  { icon: "globe", text: "More networks, where a stablecoin and real demand exist" },
  { icon: "users", text: "Community buying rounds: many buyers, many projects" },
];
