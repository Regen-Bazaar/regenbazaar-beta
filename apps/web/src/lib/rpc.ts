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
  const one = (u: string) => http(u, opts);
  return urls.length === 1 ? one(urls[0]) : fallback(urls.map(one), { rank: false, retryCount: 1 });
}
