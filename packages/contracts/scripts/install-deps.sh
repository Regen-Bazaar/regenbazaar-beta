#!/usr/bin/env bash
# Fetch Foundry dependencies at pinned versions into lib/ (which is gitignored — not vendored, not
# submodules). Run once after a fresh clone, before `forge build`/`forge test`. Idempotent: deps
# already present are only checked. CI uses this same script.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p lib

clone() { # url dir version commit
  if [ ! -d "lib/$2" ]; then
    echo "cloning $2 @ $3"
    git clone --quiet "$1" "lib/$2"
    git -C "lib/$2" checkout --quiet --detach "$4"
  fi
  # A tag can be moved, a full commit id cannot. Checked for a lib/ that was already here as well.
  local got="" changed
  if [ -e "lib/$2/.git" ]; then got="$(git -C "lib/$2" rev-parse HEAD)"; fi
  if [ "$got" != "$4" ]; then
    echo "lib/$2 is at '${got:-no git data}', expected $4 ($3). Delete lib/$2 and run this again." >&2
    exit 1
  fi
  changed="$(git -C "lib/$2" status --porcelain)" # on its own line: a failed check stops the script
  if [ -n "$changed" ]; then
    echo "lib/$2 has changed files. Delete lib/$2 and run this again." >&2
    exit 1
  fi
  echo "lib/$2 ok: $3 $4"
}

clone https://github.com/foundry-rs/forge-std forge-std v1.9.6 3b20d60d14b343ee4f908cb8079495c07f5e8981
clone https://github.com/OpenZeppelin/openzeppelin-contracts openzeppelin-contracts v5.1.0 69c8def5f222ff96f2b5beff05dfba996368aa79
clone https://github.com/OpenZeppelin/openzeppelin-contracts-upgradeable openzeppelin-contracts-upgradeable v5.1.0 fa525310e45f91eb20a6d3baa2644be8e0adba31
clone https://github.com/ethereum-attestation-service/eas-contracts eas-contracts aa47c22 aa47c22642d13d814993aa8c8a25a8ba59d795f7

echo "contract deps ready."
