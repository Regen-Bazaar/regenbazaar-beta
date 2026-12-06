#!/usr/bin/env bash
# Deploy app.regenbazaar.com to the current origin/main. Nothing else.
#
# Installed on the server as /usr/local/sbin/regenbazaar-deploy (root:root 0755). The GitHub Actions
# deploy key is pinned in lpadmin's authorized_keys as
#   restrict,command="sudo -n /usr/local/sbin/regenbazaar-deploy" ssh-ed25519 ... gha-deploy-regenbazaar
# so whatever the runner sends, the server runs this script and nothing else. A leaked key can
# redeploy main; it cannot open a shell. The installed copy is what runs: a change to this file in
# the repo takes effect only after it is copied to the server by hand (see deploy/README.md).
#
# Rebuilds and restarts only `web` and `recorder` (compose starts postgres/ipfs and re-runs migrate as
# their dependencies). The indexers are left alone: recreating them restarts a Ponder sync.
# No contract deploys, no on-chain transactions, no prune.
# Rollback puts the previous code back but not the database: keep migrations additive.
set -euo pipefail

DIR=/root/regenbazaar
REMOTE=https://github.com/Regen-Bazaar/regenbazaar-beta.git
SERVICES="web recorder"

exec 9>/run/lock/regenbazaar-deploy.lock
flock -w 1800 9 || { echo "another deploy still running after 30 min" >&2; exit 1; }
# Server-wide heavy-job queue (Paul 06.12.2026): wait for VitaCrypt CI / LP heavy jobs, never block the deploy for long.
exec 8>>/home/lpadmin/vitacrypt_ci/.lock; flock -w 1800 8 || echo "shared heavy lock busy 30 min, deploying anyway" >&2

cd "$DIR"
git() { command git -c safe.directory="$DIR" "$@"; }

# The tree used to be rsynced from a laptop. Make it a checkout once; untracked files
# (deploy/.env and its backups) stay. NEVER `git clean` here: it would delete deploy/.env.
if [ ! -d .git ]; then
    echo "==> first run: turning $DIR into a git checkout"
    git init -q
fi
# Re-pinned every run: a laptop rsync that copies its own .git must not change where we fetch from.
git remote remove origin 2>/dev/null || true
git remote add origin "$REMOTE"

echo "==> fetching"
git fetch -q origin main
TARGET=$(git rev-parse origin/main)
PREV=$(git rev-parse -q --verify HEAD 2>/dev/null || cat DEPLOYED_COMMIT 2>/dev/null || true)
echo "==> current: ${PREV:-unknown}  target: $TARGET"

WEB_PORT=$(sed -n 's/^WEB_PORT=\([0-9]\{2,5\}\)[[:space:]]*$/\1/p' deploy/.env | tail -1)
# No default: 127.0.0.1:8010 is another project's app on this server and answers 200 too.
[ -n "$WEB_PORT" ] || { echo "REFUSING: no WEB_PORT=<number> line in deploy/.env" >&2; exit 1; }

compose() { (cd "$DIR/deploy" && docker compose --env-file .env "$@"); }

healthy() {
    local i code=
    for i in $(seq 1 60); do
        code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$WEB_PORT/" || true)
        [ "$code" = 200 ] && return 0
        sleep 3
    done
    echo "web on 127.0.0.1:$WEB_PORT answered '$code', not 200" >&2
    return 1
}

up_at() {
    git checkout -q -f -B main "$1" || return 1
    compose up -d --build $SERVICES || return 1
    healthy
}

if up_at "$TARGET"; then
    echo "$TARGET" > DEPLOYED_COMMIT
    echo "OK: $(git rev-parse --short "$TARGET") is live"
    exit 0
fi

echo "==> deploy of $TARGET failed" >&2
if [ -n "$PREV" ] && [ "$PREV" != "$TARGET" ] && git cat-file -e "$PREV^{commit}" 2>/dev/null; then
    echo "==> rolling back to $PREV" >&2
    if up_at "$PREV"; then
        echo "$PREV" > DEPLOYED_COMMIT
        echo "ROLLED BACK: $(git rev-parse --short "$PREV") is live again" >&2
    else
        echo "ROLLBACK FAILED: check 'docker compose ps' in $DIR/deploy" >&2
    fi
fi
exit 1
