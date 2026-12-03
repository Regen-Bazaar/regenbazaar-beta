// Email and social sign-in with a wallet made for the person (Privy embedded wallet: an ordinary Ethereum account,
// so every signature the site asks for works as with MetaMask). Public app id, inlined at build time; without it
// the site connects wallets as before (browser extension or WalletConnect) and no Privy code is loaded.
export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
export const PRIVY_ENABLED = PRIVY_APP_ID !== "";
