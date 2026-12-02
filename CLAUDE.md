# Notes for Claude Code sessions

## Shipping from a cloud session
- No SSH from the cloud: outbound SSH is blocked there. Never try to reach the server directly.
- Deploy = merge to `main`. The `deploy` job in `.github/workflows/ci.yml` runs after the tests pass and
  ships `origin/main` to https://app.regenbazaar.com (rebuilds `web` and `recorder`). Its log must end with
  `OK: <sha> is live`; a failed deploy rolls the server back to the previous commit.
- `gh pr ...` (GraphQL) is blocked in the cloud; use REST through `gh api`, for example:
  - open: `gh api repos/Regen-Bazaar/regenbazaar-beta/pulls -f head=<branch> -f base=main -f title=... -f body=...`
  - checks: `gh api repos/Regen-Bazaar/regenbazaar-beta/commits/<sha>/check-runs`
  - merge: `gh api -X PUT repos/Regen-Bazaar/regenbazaar-beta/pulls/<n>/merge -f merge_method=squash`
  - deploy runs: `gh api 'repos/Regen-Bazaar/regenbazaar-beta/actions/runs?branch=main&per_page=5'`
- Never push to `main` directly: feature branch, PR, green CI, then merge.
- Not in this pipeline: contract deploys, on-chain transactions, indexer rebuilds, server `.env` changes.
  Those need someone with server access.
- Public repo: internal documents (`docs/`, pitch, submissions, office files) are never committed
  (`.github/scripts/no-internal-docs.sh` fails CI).
