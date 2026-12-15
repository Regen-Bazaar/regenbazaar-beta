// One place that decides which node a server-side chain call goes to. Order: the provider connection
// (RPC_URL_<chainId>), then a second provider (RPC_FALLBACK_URL_<chainId>), then the network's public node when it has
// one. With more than one address a call that fails on the first goes to the next, so one provider's outage never stops
// the site or the recorder. Browsers keep their own connections (wagmi); nothing here is sent to a visitor.
import { fallback, http, type Transport } from "viem";

export function rpcUrls(chainId: number, publicUrl?: string): string[] {
  const urls = [process.env[`RPC_URL_${chainId}`], process.env[`RPC_FALLBACK_URL_${chainId}`], publicUrl].map((u) => u?.trim()).filter((u): u is string => !!u);
  return [...new Set(urls)];
}

export function rpcTransport(chainId: number, publicUrl?: string, opts: { timeout?: number; retryCount?: number } = {}): Transport {
  const urls = rpcUrls(chainId, publicUrl);
  if (!urls.length) throw new Error(`no network connection configured for chain ${chainId}`);
  const one = (u: string) => onChain(chainId, http(u, opts));
  return urls.length === 1 ? one(urls[0]) : fallback(urls.map(one), { rank: false, retryCount: 1 });
}

/**
 * A connection that proves, before its first answer is used, that it is the chain it should be. A second provider set to
 * another chain by mistake then fails instead of answering "no events" for the right chain.
 */
export function onChain(chainId: number, make: Transport): Transport {
  return (params) => {
    const inner = make(params);
    let proven: Promise<void> | null = null;
    return {
      ...inner,
      request: (async (args: { method: string; params?: unknown }) => {
        proven ??= inner.request({ method: "eth_chainId" }).then((id) => {
          if (Number(BigInt(id as string)) !== chainId) throw new Error(`a connection for chain ${chainId} answers as chain ${Number(BigInt(id as string))}`);
        });
        try {
          await proven;
        } catch (e) {
          proven = null; // ask again next time (a node that was down is not a wrong node)
          throw e;
        }
        return inner.request(args as never);
      }) as typeof inner.request,
    };
  };
}
