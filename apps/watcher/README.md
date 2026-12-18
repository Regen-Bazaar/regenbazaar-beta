# Regen Bazaar watcher

A Cloudflare Worker that runs outside our server. Every minute it reads the chains in `src/config.ts`, asks the site two
read-only questions, and sends Telegram alerts to the approved chats. It holds no wallet key and sends no transactions.

- New impact record under our schema: message with a link and the facts read from the chain, sent again every 4 hours until
  an approved chat confirms it; no listing on the site after a short grace time raises an alert that repeats every 5
  minutes until the button is pressed.
- A generation 5 sale below the approved price (a reused record may be listed higher, never lower).
- Changes of a Safe (owners, threshold, modules, guards): put the Safe's address in `contracts`.
- Pause, unpause, role changes, changes waiting in the timelock, withdrawn and reinstated impacts, upgrades.
- Stopped recorder, silent site, low gas on the server wallets, changed name servers; once a day a reminder while any of these is still open (silent when all is well).

Secrets (`wrangler secret put`): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS` (comma separated), `TELEGRAM_WEBHOOK_SECRET`;
optional `RPC_URL_<chainId>`, `RPC_FALLBACK_URL_<chainId>`. Addresses live in `src/config.ts`; switching a network to
another contract generation means editing the addresses and schema there and deploying.

Own dependencies and lockfile (outside the site's workspace). Checks: `pnpm install --ignore-workspace && pnpm typecheck && pnpm test`.
