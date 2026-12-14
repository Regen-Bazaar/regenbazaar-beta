# Code review rules: Regen Bazaar

Read by `/code-review` from `main`. Review runs on PRs that touch the areas below, always at `high`. This repo is public: no internal details, keys or addresses of private infrastructure here.

## High risk: review strictly, report every doubt as important
- Contracts `packages/contracts/src` (marketplace, primary sale, REBAZ, TRWI, staking, attester resolver): access control, reentrancy, integer and rounding errors, who receives funds, events the indexer relies on. Deploy scripts never run from CI.
- Database `packages/db` (schema, migrations, `first-admin`, cleanups): data loss, migrations that rewrite user data, admin bootstrap.
- Sign-in and API `apps/web/src/app/api` (wallet sign-in with nonce, `auth/me`, `action-log`): the nonce is single-use and expires, the signature is checked before trusting the address, every route checks who is calling.
- Indexer `apps/indexer`: ABI matches deployed contracts, no double counting on reorgs or replays.

## Rules
- Token amounts use integer units end to end; display rounding never feeds back into stored values.
- Signed messages include domain, chain and nonce; no replay across networks.
- SQL through Drizzle or parameterised queries only.
- No secrets, private keys or RPC keys in code, tests, fixtures or logs.
- Internal documents stay out of the repo (`.github/scripts/no-internal-docs.sh`).

## Skip
UI and text-only changes outside these paths need no review.
