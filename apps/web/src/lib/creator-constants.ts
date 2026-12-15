// Shared by the server and the sign-in screens (no Node imports here).
import { keccak256, stringToBytes } from "viem";

export const CREATOR_SIGN_IN_STATEMENT = "Sign in to Regen Bazaar as impact creator";

// Sending a report: the creator's wallet signs a Sign-In with Ethereum message whose only resource is the hash of
// the exact report text sent. Nothing goes on-chain and it costs nothing; the signature proves that the payout
// wallet's owner sent this report and nothing else, and it is kept with the report.
export const SUBMIT_STATEMENT = "Send this impact to Regen Bazaar for review. Every sale pays this wallet, and it cannot be changed later.";
export const REPORT_RESOURCE_PREFIX = "urn:regenbazaar:report:";

/** The one resource a report signature names: the hash of exactly the report text sent. */
export const reportResource = (report: string) => `${REPORT_RESOURCE_PREFIX}${keccak256(stringToBytes(report))}`;
