<p align="center"><img src=".github/assets/logo-512.png" width="80" alt="Regen Bazaar"></p>
<h1 align="center">Regen Bazaar</h1>
<p align="center"><b>Tokenize real-world impact you have already delivered, or buy it from the people who did the work.</b></p>
<p align="center">
  <a href="https://app.regenbazaar.com"><b>Try it</b></a> ·
  <a href="https://app.regenbazaar.com/guide">Guide</a> ·
  <a href="https://app.regenbazaar.com/methodology">How impact is scored</a> ·
  <a href="#contracts">Contracts</a> ·
  <a href="https://app.regenbazaar.com/roadmap">Roadmap</a>
</p>
<p align="center"><img src=".github/assets/2-marketplace.png" width="820" alt="Marketplace: cards with the work done, proof level, Impact Value and price of one edition"></p>

> Public beta on three test networks: **Arbitrum Sepolia**, **Celo Sepolia** and **Robinhood Chain testnet**.
> Buyers pay in test tokens, and the impacts and organisations in the app are samples.

This repository holds the app, the smart contracts and the scoring engine of Regen Bazaar, a marketplace for
**tokenized real-world impact (tRWI)**. An impact creator (a foundation, a community or one person) describes work already
done in one of six areas: environment, animals, education, poverty, social, health. A validator checks the proof,
and the impact is listed in 100 editions. A buyer purchases editions, and the people who did the work are paid in the same transaction.

## From description to purchase

1. **Extract.** An LLM reads the impact creator's text and lists actions with quantities. The impact creator checks the list.
2. **Score.** `packages/impact-engine` converts quantities to physical units and computes the Impact Value with a
   deterministic, versioned formula (methodology v0.2): `area score = Σ units × AW × SM × ESM × S`,
   `IV = Σ area score × k`. The LLM has no part in the score.
   Every factor is explained on the [methodology page](https://app.regenbazaar.com/methodology).
3. **Verify.** A validator (today someone from our team) signs in with a wallet, checks the evidence and sets the proof level. Levels P1 to P4 can be
   listed; P0 (no proof) cannot. The level changes the price and leaves the Impact Value as it is.
4. **Record.** The metadata goes to IPFS and the claim is attested on-chain with EAS (Ethereum Attestation Service).
   Editions are minted later, when someone buys them.
5. **Buy.** The platform signs a voucher, the buyer approves the stablecoin and redeems the voucher. The sale
   contract mints the editions and splits the payment in that one transaction.
6. **Retire.** The buyer can burn editions in their own name. On the current contracts this writes a numbered
   contribution statement on-chain.

An impact is attested and listed only on the network chosen when it was sent, so the same work is not sold on two chains.

## Contracts

Arbitrum Sepolia and Celo Sepolia have run contract revision 4 since 2 December 2026. Robinhood Chain testnet runs
the previous version. A revision is a set of contracts, and each contract in it keeps its own version number. Full records with roles and transactions: [`packages/contracts/deployments`](packages/contracts/deployments).

**Revision 4**, paid in Circle's testnet USDC, source verified on [Sourcify](https://sourcify.dev) (exact match):

| Contract | Arbitrum Sepolia (421614) | Celo Sepolia (11142220) |
|---|---|---|
| RegenPrimarySaleV3 | [`0x0AbbEa7A36eB4d66A264E5908032fD8835a9A34C`](https://repo.sourcify.dev/421614/0x0AbbEa7A36eB4d66A264E5908032fD8835a9A34C) | [`0x7F992AAbE7D6EB69363711CdDeaf8895646A0C69`](https://repo.sourcify.dev/11142220/0x7F992AAbE7D6EB69363711CdDeaf8895646A0C69) |
| TRWIV4 (ERC-1155, UUPS proxy) | [`0xa9C4FFDA1Be1b2eFd05FAE25A48399E17D4D2cf8`](https://repo.sourcify.dev/421614/0xa9C4FFDA1Be1b2eFd05FAE25A48399E17D4D2cf8) | [`0xa46c092D014D8Fc79712f566F5b96BDfa3Af53A5`](https://repo.sourcify.dev/11142220/0xa46c092D014D8Fc79712f566F5b96BDfa3Af53A5) |
| RegenMarketplaceV2 (resale, not in the app yet) | [`0x120fbD2A998f5280e412C29CC9b25CE00dA353bB`](https://repo.sourcify.dev/421614/0x120fbD2A998f5280e412C29CC9b25CE00dA353bB) | [`0x36AE5263280A4F371975512f362ee5eEfDCFe166`](https://repo.sourcify.dev/11142220/0x36AE5263280A4F371975512f362ee5eEfDCFe166) |
| AuthorizedAttesterResolver | [`0x20586F5E981761a3C0132eF21d93661f1142b94D`](https://repo.sourcify.dev/421614/0x20586F5E981761a3C0132eF21d93661f1142b94D) | [`0x7AaDFBDbb21f8F208119266aFC81585357BBb18E`](https://repo.sourcify.dev/11142220/0x7AaDFBDbb21f8F208119266aFC81585357BBb18E) |
| TimelockController (admin) | [`0x787c0Ac5009134B7bA8D326e4Cf938D09e808a85`](https://repo.sourcify.dev/421614/0x787c0Ac5009134B7bA8D326e4Cf938D09e808a85) | [`0xbcb23d2792c016D7ab5752EA05A6c1b78C143764`](https://repo.sourcify.dev/11142220/0xbcb23d2792c016D7ab5752EA05A6c1b78C143764) |
| Example purchase | [`0x67720ded…`](https://sepolia.arbiscan.io/tx/0x67720ded1e3ba145fa2aeb3505c322b311ea5a4378bb3637c693163b74390e0d) | [`0xbbad0bf7…`](https://celo-sepolia.blockscout.com/tx/0xbbad0bf7cc6b78c06b795f3e2d2a9b46ee5ed3ac58533eed16c463b134035b7e) |

**Robinhood Chain testnet (46630)**, paid in Paxos testnet USDG:

| Contract | Address |
|---|---|
| RegenPrimarySale v2 | [`0x7E8bE9B2278EF55c3C05316035d0F9BA35757FCf`](https://explorer.testnet.chain.robinhood.com/address/0x7E8bE9B2278EF55c3C05316035d0F9BA35757FCf) |
| TRWI (ERC-1155, UUPS proxy) | [`0x6F2C6F81DDd35199d2e015710c61CC6D8B5de9da`](https://explorer.testnet.chain.robinhood.com/address/0x6F2C6F81DDd35199d2e015710c61CC6D8B5de9da) |
| Example purchase with a partner share | [`0xea018465…`](https://explorer.testnet.chain.robinhood.com/tx/0xea018465f438220f00aff9cd172254556d6bcb110ae6d90e61bf472133d1b338) |

**How a sale is split.** The platform takes 2.5% and the impact creator receives the rest, 97.5% in both revision 4 examples
above. If a partner organisation brought the impact, it receives a fixed share from the impact creator's part. In the
Robinhood example the split is 92.5% impact creator, 5% partner, 2.5% platform. The contract sets upper limits for any sale:
10% for the platform, 10% for a partner, 15% for both together.

**What revision 4 changed:**
- The attestation now carries the proof level, the methodology version, the validator and the partner.
- The voucher carries a mint cap. An impact at proof level 1 can sell 25 of its 100 editions until a validator
  confirms a higher level, 30 days pass after the first sale without a dispute, or an admin lifts the limit.
- A false claim can be withdrawn. Minting, retiring and resale on our marketplace stop; editions already bought stay with their holders.
- Admin rights sit behind a timelock (5 minutes on the test networks), and a separate guardian key can only pause.

The contracts have been through our own internal security review. An external audit has not been done.

## Layout
```
apps/
  web/            Next.js app: marketplace, impact pages, tokenize, My impact, ranks, validator workspace,
                  methodology, guide; APIs, including the public catalogue /api/impact.
                  Also the recorder job: purchases and retirements of all three networks → Postgres.
  indexer/        Ponder event indexer → Postgres.
packages/
  impact-engine/  Impact Value, price, proof levels, buyer levels and badges. Deterministic, no dependencies.
  pipeline/       moderation, extraction of actions, scoring, saving. Rule-based fallback without an LLM key.
  db/             Drizzle schema and migrations; PGlite for development, Postgres in production.
  contracts/      Foundry project. src/revision4 is the current version; src/ also keeps the earlier contracts.
deploy/           Dockerfile, compose file, nginx and deploy script for app.regenbazaar.com.
```

The chain is the source of truth for ownership, sales and retirements. Postgres holds what is off-chain (profiles,
submissions, the validators' queue) and a copy of the on-chain history for fast reading.

**Toolchain:** pnpm workspaces, Next.js 15, React 19, Tailwind 4, Foundry (Solidity 0.8.29), Drizzle, PGlite, Ponder.
Sign-in by email, Google or a wallet goes through Privy.

## Run
```bash
pnpm install
pnpm web:dev            # http://localhost:3000, in-process database with demo data, no Docker needed
```

## Test
```bash
bash packages/contracts/scripts/install-deps.sh   # once: fetch pinned Foundry dependencies into lib/
pnpm contracts:test                        # 202 tests
pnpm --filter @rb/impact-engine test       # 102
pnpm --filter @rb/db test                  # 7
pnpm --filter @rb/pipeline test            # 40
pnpm --filter web test                     # 267
pnpm web:build                             # production build
```
Counts are from the CI run of 7 December 2026.

## Configuration
See the `.env.example` files in `apps/web`, `packages/contracts` and `deploy`.
- `ANTHROPIC_API_KEY`: optional. Claude runs moderation and extraction (`ANTHROPIC_MODEL`, default `claude-sonnet-5-5`).
- `DEEPSEEK_API_KEY`: optional OpenAI-compatible fallback. With neither key, extraction uses fixed rules.
- `DATABASE_URL`: set it to use Postgres; leave it out locally for the in-process database.
- `NEXT_PUBLIC_PRIVY_APP_ID`: optional. Without it the site connects wallets only.

## History
Regen Bazaar began on Celo: a litepaper and a demo in 2025, contract prototypes on Stellar, Starknet and Move, then EVM
contracts and a web app for Celo Proof of Ship. The current version carries those lessons forward. It started on Celo
Sepolia in June 2026 and opened as a public beta on three test networks in September. The timeline with links is on
[our organisation page](https://github.com/Regen-Bazaar).
