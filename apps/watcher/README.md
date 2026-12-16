# Regen Bazaar watcher

A Cloudflare Worker that runs outside our server. Every minute it reads the chains in `src/config.ts`, asks the site two
read-only questions, and sends Telegram alerts to the approved chats. It holds no wallet key and sends no transactions.

- New impact record under our schema: message with a link; no listing on the site after a short grace time raises an alert
  that repeats until an approved chat presses the button.
- Pause, unpause, role changes, changes waiting in the timelock, withdrawn and reinstated impacts, upgrades.
- Stopped recorder, silent site, low gas on the server wallets, changed name servers, daily "I am alive".

Secrets (`wrangler secret put`): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS` (comma separated), `TELEGRAM_WEBHOOK_SECRET`;
optional `RPC_URL_<chainId>`, `RPC_FALLBACK_URL_<chainId>`. Addresses live in `src/config.ts`; switching a network to
another contract generation means editing the addresses and schema there and deploying.

Own dependencies and lockfile (outside the site's workspace). Checks: `pnpm install --ignore-workspace && pnpm typecheck && pnpm test`.
