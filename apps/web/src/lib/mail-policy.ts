// What the notice sender needs from the mail module, in one place.
import { mailOn, sendMail, testAllowlist } from "./mail";
export { mailOn, sendMail };
export const mayAllowlisted = (address: string) => testAllowlist().has(address.toLowerCase());
