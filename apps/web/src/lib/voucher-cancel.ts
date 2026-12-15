// Generation 5: cancelling the purchase permissions already signed for one impact. A voucher carries the sale
// contract's nonce for its token; raising that nonce (bumpNonce, SIGNER key) makes every earlier voucher revert at
// redeem. Called after a stop, a review pause or a limit change. The database change that stops new vouchers comes
// first, so the only vouchers left to cancel are the ones already out, and those die by themselves after 10 minutes.
import type { Hex } from "viem";
import type { Network } from "./networks";
import { onchainEnabled, sendBumpNonce } from "./onchain";

export interface VoucherChain {
  bump(net: Network, tokenId: bigint): Promise<Hex>;
}
export type Cancelled = { cancelled: true; tx: Hex } | { cancelled: false; skipped: true } | { cancelled: false; error: string };

export async function cancelVouchers(net: Network, tokenId: string, chain: VoucherChain = { bump: sendBumpNonce }): Promise<Cancelled> {
  if (net.primarySaleVersion !== 4 || !onchainEnabled()) return { cancelled: false, skipped: true };
  try {
    return { cancelled: true, tx: await chain.bump(net, BigInt(tokenId)) };
  } catch (e) {
    // The action that asked for this has already happened; the outstanding vouchers still end within 10 minutes.
    return { cancelled: false, error: e instanceof Error ? e.message.slice(0, 200) : "could not cancel open purchase permissions" };
  }
}
