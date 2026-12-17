// The words of /terms and /privacy. They are promises made in the project's name: change them only with the
// owner's yes, and keep the privacy part equal to what the code does and to the services production is set up with
// (DEEPSEEK_BASE_URL points at OpenRouter there).

export const SUPPORT_EMAIL = "info@regenbazaar.com";
export const LEGAL_UPDATED = "16 December 2026";

export interface LegalSection {
  title: string;
  text: string;
  email?: boolean; // the support address follows the text
}

export const TERMS: LegalSection[] = [
  {
    title: "Who makes it",
    text: "Regen Bazaar is made by a community and works as a DAO. There is no company behind it, and no individual is personally responsible for it. “We” on this site means that community.",
  },
  {
    title: "Your own risk",
    text: "You use the platform at your own risk. It is provided as is, and nobody who builds or runs it is liable for your losses.",
  },
  {
    title: "What you buy",
    text: "You buy tokenized created impact (tRWI): a record of good work that is already done, such as a cleanup or tree planting. Each impact is sold in a limited number of editions. A validator, someone other than the person who reported the work, checks it before it goes on sale. You see the price and how it is split before you buy.",
  },
  {
    title: "Payment",
    text: "You pay in USDC or another stablecoin shown at the purchase. The money goes straight to the recipients shown there, and a blockchain payment cannot be undone once it is sent. On a test network you pay with test coins that have no value.",
  },
  {
    title: "Price and resale",
    text: "We do not promise that the price will grow or that you will be able to resell an edition.",
  },
  {
    title: "If you are an impact creator",
    text: "You are responsible for your report being true. Impact that turns out to be false is taken off sale and marked as withdrawn.",
  },
  {
    title: "Early version",
    text: "The platform is at an early stage. The smart contracts that handle payments have not had an external audit yet.",
  },
  {
    title: "Sanctions",
    text: "Wallets on the US sanctions list may not buy or sell here.",
  },
  {
    title: "If something goes wrong",
    text: "Write to us and we will look into your case.",
    email: true,
  },
];

export const PRIVACY: LegalSection[] = [
  {
    title: "What everyone can see",
    text: "After an impact is approved, everyone can see the impact creator's name and wallet, the description, the links and costs given in the report, the location to within about 1 km, and uploaded photos with camera data removed. Photos added as a link stay on the site they came from, as they are there.",
  },
  {
    title: "What only validators see",
    text: "The exact location and the originals of uploaded photos.",
  },
  {
    title: "Services we use",
    text: "Privy handles sign-in by email or Google. The text of reports and messages is sent to an AI service, Anthropic or OpenRouter, to be checked. Maps, wallet connection and blockchain access come from outside services too. All services that your browser connects to see your IP address.",
  },
  {
    title: "Visits",
    text: "There are no ads and no visitor analytics. Our server keeps an ordinary visit log with IP addresses.",
  },
  {
    title: "Deleting your data",
    text: "Records on a blockchain and in IPFS, a public file network, cannot be deleted. Everything else we delete if you write to us.",
    email: true,
  },
];
