// Shared by the server and the join sheet (no Node imports here).
export const BOARD_STATEMENT = "Show me on the Regen Bazaar buyers boards under a name I choose. Signing is free and moves no tokens.";
export const NAME_MIN = 3;
export const NAME_MAX = 24;
export const PUBLIC_LINE = "Your profile shows the name you chose. Purchases themselves are public on the chain.";

const RESERVED = new Set(["you", "admin", "validator", "regen bazaar", "regenbazaar", "regen_bazaar", "rb", "a buyer", "buyer", "anonymous"]);

/** Tidy a typed name: one space between words, no spaces at the ends. */
export const tidyName = (raw: string) => raw.normalize("NFKC").replace(/\s+/g, " ").trim();
/** The form names are compared in, and the address of the public profile. */
export const nameKey = (name: string) => tidyName(name).toLowerCase();

/** Null when the name can be shown; otherwise the reason, in words for the person. */
export function nameProblem(raw: string): string | null {
  const name = tidyName(raw);
  if (name.length < NAME_MIN) return `Use at least ${NAME_MIN} characters.`;
  if (name.length > NAME_MAX) return `Use ${NAME_MAX} characters at most.`;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(name)) return "Use letters, digits, spaces, dots, dashes and underscores, starting with a letter or a digit.";
  if (/0x[0-9a-f]{6,}/i.test(name) || /\.(eth|sol|base|arb)$/i.test(name)) return "A name that looks like a wallet address is not shown: boards carry no addresses.";
  if (/(https?:|www\.|\.(com|org|net|io|xyz|app|co|me|ru|info|link|site|online)$)/i.test(name)) return "A name cannot be a link.";
  if (RESERVED.has(name.toLowerCase())) return "This name is kept for the site. Choose another one.";
  return null;
}
