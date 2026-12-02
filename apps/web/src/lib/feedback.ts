// Feedback form (next-version 2.7 row 10): what a person typed, the page they were on, the time, and a contact
// only if they typed one. No wallet address is stored: anything that looks like one is removed from the text.
export const FEEDBACK_TOPICS = ["wallet", "tokens", "buying", "tokenizing", "other"] as const;
export type FeedbackTopic = (typeof FEEDBACK_TOPICS)[number];
export const FEEDBACK_MIN = 5;
export const FEEDBACK_MAX = 2000;
export const CONTACT_MAX = 200;
export const FEEDBACK_PER_IP_PER_HOUR = 5;
export const FEEDBACK_GLOBAL_PER_HOUR = 100;

const ADDRESS = /0x[0-9a-fA-F]{40}\b/g;
export const stripAddresses = (s: string) => s.replace(ADDRESS, "[address removed]");

export type FeedbackInput = { topic: FeedbackTopic; text: string; page: string; contact: string | null };

/** Reads a request body. Only the four known fields are taken; anything else in the body is ignored. */
export function parseFeedback(body: unknown): { ok: true; value: FeedbackInput } | { ok: false; error: string } {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const topic = FEEDBACK_TOPICS.find((t) => t === b.topic);
  if (!topic) return { ok: false, error: "Choose where you got stuck." };
  if (typeof b.text !== "string") return { ok: false, error: "Say what happened." };
  const text = stripAddresses(b.text.replace(/\u0000/g, "").trim());
  if (text.length < FEEDBACK_MIN) return { ok: false, error: "Say what happened, in a few words." };
  if (text.length > FEEDBACK_MAX) return { ok: false, error: `Keep it under ${FEEDBACK_MAX} characters.` };
  // The page is a path of our own site, without the query (a query can carry a wallet address).
  const rawPage = typeof b.page === "string" ? b.page : "/";
  const page = stripAddresses((rawPage.startsWith("/") ? rawPage : "/").split(/[?#]/)[0].slice(0, 200));
  let contact: string | null = null;
  if (typeof b.contact === "string" && b.contact.trim()) {
    contact = b.contact.trim();
    if (contact.length > CONTACT_MAX) return { ok: false, error: `Keep the contact under ${CONTACT_MAX} characters.` };
    if (ADDRESS.test(contact)) return { ok: false, error: "A wallet address is not a contact. Leave an email or a messenger name, or nothing." };
  }
  return { ok: true, value: { topic, text, page, contact } };
}
