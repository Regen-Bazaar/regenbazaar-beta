// Recorded answers of the DeCleanup contracts and IPFS (07.12.2026, exact places blanked), replayed so tests never
// touch a network (not a test file). A call that was not recorded fails the test.
import { readFileSync } from "node:fs";
import { createPublicClient, custom } from "viem";
import { base, celo } from "viem/chains";
import type { ChainReader, ReadDeps } from "../src/lib/decleanup/read";
import type { CleanupSource } from "../src/lib/decleanup/sources";

const file = (name: string) => readFileSync(new URL(`./fixtures/decleanup/${name}`, import.meta.url));
const CALLS = JSON.parse(file("chain.json").toString()) as Record<string, { result?: string; error?: { code: number; message: string; data: string } }>;

export const FORM_10_CID = "bafkreialcx43mvcp7i6fpfuknbuk6hys7gi3452mnkbm6vgkyjn6j7dta4";
export const FORM_10 = file("form-celo-10.json");
export const SAFE = "0xf6ea014f47cf04ff218139c316a40fe2854b3690"; // submitter of Celo #10
export const SAFE_OWNER = "0xb11ab239ffce16716442ad2bb4ad24a76bc2a6bc";
export const EOA_SUBMITTER = "0xd76c1a451b7d52405b6f4f8ee3c04989b656e9bf"; // submitter of Celo #0

/** The recorded answer to one JSON-RPC call, or undefined when it was never recorded. */
export function recordedAnswer(chainId: number, method: string, params: readonly unknown[]) {
  if (method === "eth_call") {
    const call = params[0] as { to: string; data: string };
    return CALLS[`${chainId}:${call.to.toLowerCase()}:${call.data}`];
  }
  return method === "eth_getCode" ? CALLS[`${chainId}:code:${String(params[0]).toLowerCase()}`] : undefined;
}

export function replayClient(source: CleanupSource): ChainReader {
  const chain = source.chainId === base.id ? base : celo;
  const transport = custom(
    {
      async request({ method, params }: { method: string; params: unknown[] }) {
        const hit = recordedAnswer(chain.id, method, params);
        if (!hit) throw new Error(`no recorded answer for ${method} ${JSON.stringify(params)}`);
        if (hit.error) throw hit.error;
        return hit.result;
      },
    },
    { retryCount: 0 },
  );
  return createPublicClient({ chain, transport }) as ChainReader;
}

/** Serves the recorded form of Celo #10; every other file is "not found". */
export const replayFetch = (async (url: string) =>
  String(url).endsWith(FORM_10_CID) ? new Response(FORM_10) : new Response("no", { status: 404 })) as typeof fetch;

export const replay: ReadDeps = { client: replayClient, fetch: replayFetch };
