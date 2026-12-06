// A public RPC node can answer a read one block behind the transaction that was just mined (Celo Sepolia does it
// often: old balance, "block is out of range"). A retry on the value cannot know what the new value should be;
// the receipt's block number can. So after a transaction we wait until the node we read from has reached that block.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** True once the node reports a head at or past `block`; false when it is still behind after `timeoutMs` (the caller goes on). */
export async function waitForBlock(
  client: { getBlockNumber: (a?: { cacheTime?: number }) => Promise<bigint> },
  block: bigint,
  { timeoutMs = 15_000, intervalMs = 500 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      if ((await client.getBlockNumber({ cacheTime: 0 })) >= block) return true;
    } catch {
      // a failed head request counts as "not yet"
    }
    if (Date.now() >= until) return false;
    await sleep(intervalMs);
  }
}

/** Wait for a mined transaction, then for the node to catch up with its block, so the next read sees its effect. */
export async function confirmedAndSynced<R extends { blockNumber: bigint }>(
  client: { waitForTransactionReceipt: (a: { hash: `0x${string}` }) => Promise<R>; getBlockNumber: (a?: { cacheTime?: number }) => Promise<bigint> },
  hash: `0x${string}`,
): Promise<R> {
  const receipt = await client.waitForTransactionReceipt({ hash });
  await waitForBlock(client, receipt.blockNumber);
  return receipt;
}
