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
# Zero-downtime switch (blue/green). Two copies of the web app exist in docker-compose.yml: `web` on
# WEB_PORT and `web_alt` on WEB_PORT_ALT (default 8014). nginx sends traffic to the port written in
# /etc/nginx/regenbazaar-active.conf (included by an upstream block in regenbazaar.conf). A deploy:
#   1. builds the images (the live copy keeps serving the whole time, this is the slow part),
#   2. starts the copy that is NOT live on the new image (this also runs migrations),
#   3. waits until it answers 200 on its own port,
#   4. replaces the recorder (it is not user-facing),
#   5. rewrites regenbazaar-active.conf, `nginx -t`, graceful reload, checks the site through nginx,
#   6. stops the old copy after a short grace period.
# Until step 5 completes nothing user-visible has changed, so a failed health check, a cancelled job or
# a dropped SSH connection at any earlier point leaves the old copy serving. A failure undoes whatever
# was already changed (see rollback). Which copy is live is read from the nginx file, never guessed.
#
# Rebuilds and restarts only `web`/`web_alt` and `recorder` (compose starts postgres/ipfs and re-runs migrate
# as their dependencies). The indexers are left alone: recreating them restarts a Ponder sync.
# No contract deploys, no on-chain transactions, no prune.
# Rollback puts the previous code back but not the database: keep migrations additive (the new copy
# migrates while the old one still serves, so a migration must also work for the old code).
set -euo pipefail

DIR=/root/regenbazaar
REMOTE=https://github.com/Regen-Bazaar/regenbazaar-beta.git
ACTIVE=/etc/nginx/regenbazaar-active.conf
SITE=app.regenbazaar.com
LOG=/var/log/regenbazaar-deploy.log
GRACE=15

exec 9>/run/lock/regenbazaar-deploy.lock
flock -w 1800 9 || { echo "another deploy still running after 30 min" >&2; exit 1; }
# Server-wide heavy-job queue (Paul 06.12.2026): wait for VitaCrypt CI / LP heavy jobs, never block the deploy for long.
exec 8>>/home/lpadmin/vitacrypt_ci/.lock; flock -w 1800 8 || echo "shared heavy lock busy 30 min, deploying anyway" >&2

cd "$DIR"
git() { command git -c safe.directory="$DIR" "$@"; }
log() { echo "$@" 2>/dev/null || true; }
compose() { (cd "$DIR/deploy" && docker compose --env-file .env "$@"); }

# The tree used to be rsynced from a laptop. Make it a checkout once; untracked files
# (deploy/.env and its backups) stay. NEVER `git clean` here: it would delete deploy/.env.
if [ ! -d .git ]; then
    log "==> first run: turning $DIR into a git checkout"
    git init -q
fi
# Re-pinned every run: a laptop rsync that copies its own .git must not change where we fetch from.
git remote remove origin 2>/dev/null || true
git remote add origin "$REMOTE"

log "==> fetching"
git fetch -q origin main
TARGET=$(git rev-parse origin/main)
# What is actually live: DEPLOYED_COMMIT first (a cancelled run can leave HEAD on a commit that never went live).
PREV=$(cat DEPLOYED_COMMIT 2>/dev/null || git rev-parse -q --verify HEAD 2>/dev/null || true)
log "==> current: ${PREV:-unknown}  target: $TARGET"

env_value() { sed -n "s/^$1=\([0-9]\{2,5\}\)[[:space:]]*\$/\1/p" deploy/.env | tail -1; }
WEB_PORT=$(env_value WEB_PORT)
WEB_PORT_ALT=$(env_value WEB_PORT_ALT); WEB_PORT_ALT=${WEB_PORT_ALT:-8014}
# No default: 127.0.0.1:8010 is another project's app on this server and answers 200 too.
[ -n "$WEB_PORT" ] || { echo "REFUSING: no WEB_PORT=<number> line in deploy/.env" >&2; exit 1; }
[ "$WEB_PORT" != "$WEB_PORT_ALT" ] || { echo "REFUSING: WEB_PORT and WEB_PORT_ALT are both $WEB_PORT" >&2; exit 1; }

[ -f "$ACTIVE" ] || { echo "REFUSING: $ACTIVE missing (nginx upstream not set up, see deploy/README.md)" >&2; exit 1; }
LIVE_PORT=$(sed -n 's/^[[:space:]]*server 127\.0\.0\.1:\([0-9]\{2,5\}\);.*/\1/p' "$ACTIVE" | head -1)
if [ "$LIVE_PORT" = "$WEB_PORT" ]; then
    LIVE_SVC=web;     IDLE_SVC=web_alt; IDLE_PORT=$WEB_PORT_ALT
elif [ "$LIVE_PORT" = "$WEB_PORT_ALT" ]; then
    LIVE_SVC=web_alt; IDLE_SVC=web;     IDLE_PORT=$WEB_PORT
else
    echo "REFUSING: $ACTIVE points at '${LIVE_PORT:-nothing}', not at $WEB_PORT or $WEB_PORT_ALT" >&2; exit 1
fi
log "==> live: $LIVE_SVC on $LIVE_PORT   idle: $IDLE_SVC on $IDLE_PORT"

write_active() {
    local tmp; tmp=$(mktemp "$ACTIVE.XXXXXX") || return 1
    printf 'server 127.0.0.1:%s;\n' "$1" > "$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$ACTIVE"
}
nginx_apply() { nginx -t && systemctl reload nginx; }
site_code() {
    curl -sk -o /dev/null -w '%{http_code}' --max-time 10 --resolve "$SITE:443:127.0.0.1" "https://$SITE/" || true
}
healthy() {  # healthy <port>
    local i code=
    for i in $(seq 1 60); do
        code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:$1/" || true)
        [ "$code" = 200 ] && return 0
        sleep 3
    done
    echo "web on 127.0.0.1:$1 answered '$code', not 200" >&2
    return 1
}

# Undo only what this run already changed. Runs on every exit that is not a finished deploy
# (failed health check, set -e, SSH dropped, job cancelled).
STATE_CHECKED_OUT=0; STATE_IDLE_STARTED=0; STATE_RECORDER=0; STATE_FLIPPED=0; DONE=0
rollback() {
    set +e +o pipefail
    echo "==> deploy of $TARGET failed, undoing" >&2
    if [ "$STATE_FLIPPED" = 1 ]; then
        write_active "$LIVE_PORT" && nginx_apply
        echo "    nginx points at $LIVE_SVC ($LIVE_PORT) again" >&2
    fi
    if [ "$STATE_RECORDER" = 1 ]; then
        docker tag regenbazaar_build:rollback regenbazaar_build:latest
        compose up -d --no-build --no-deps recorder
        echo "    recorder back on the previous image" >&2
    fi
    if [ "$STATE_IDLE_STARTED" = 1 ]; then
        compose rm -sf "$IDLE_SVC" >/dev/null 2>&1
    fi
    if [ "$STATE_CHECKED_OUT" = 1 ] && [ -n "$PREV" ]; then
        git checkout -q -f -B main "$PREV"
    fi
    echo "ROLLED BACK: the previous copy ($LIVE_SVC, ${PREV:-unknown commit}) is still live (site answers $(site_code))" >&2
}
on_exit() { local rc=$?; [ "$DONE" = 1 ] || rollback; exit $rc; }
# Output may go to a dead SSH pipe after a cancel: log into a file from then on, run the EXIT trap, stop.
on_signal() { exec >>"$LOG" 2>&1; exit 1; }
trap on_exit EXIT
trap on_signal HUP INT TERM PIPE

# --- 1. build (live copy untouched) ---
git checkout -q -f -B main "$TARGET"
STATE_CHECKED_OUT=1
# Fast way back for the recorder: the image its running container uses right now.
rec_img=$(docker inspect -f '{{.Image}}' regenbazaar_recorder 2>/dev/null || true)
[ -n "$rec_img" ] && docker tag "$rec_img" regenbazaar_build:rollback
compose build web recorder

# --- 2. start the idle copy on the new image (runs migrations as its dependency) ---
compose rm -sf "$IDLE_SVC" >/dev/null 2>&1 || true
if [ -n "$(ss -Hltn "sport = :$IDLE_PORT")" ]; then
    echo "REFUSING: 127.0.0.1:$IDLE_PORT is taken by something else" >&2; exit 1
fi
STATE_IDLE_STARTED=1
compose up -d --no-build "$IDLE_SVC"
healthy "$IDLE_PORT"

# --- 3. recorder (not user-facing) ---
if [ -n "$rec_img" ]; then STATE_RECORDER=1; fi
compose up -d --no-build --no-deps recorder
sleep 10
[ "$(docker inspect -f '{{.State.Running}} {{.State.Restarting}}' regenbazaar_recorder)" = "true false" ] \
    || { echo "recorder is not running on the new image" >&2; exit 1; }

# --- 4. switch nginx ---
STATE_FLIPPED=1
write_active "$IDLE_PORT"
nginx_apply || { echo "nginx -t / reload failed" >&2; exit 1; }
for i in 1 2 3 4 5; do
    code=$(site_code); [ "$code" = 200 ] && break; sleep 2
done
[ "$code" = 200 ] || { echo "site answered '$code' through nginx after the switch" >&2; exit 1; }
DONE=1   # the new copy serves; from here nothing is undone
echo "$TARGET" > DEPLOYED_COMMIT

# --- 5. retire the old copy ---
sleep "$GRACE"   # let requests that started on the old copy finish
compose stop "$LIVE_SVC" >/dev/null 2>&1 || log "warning: could not stop $LIVE_SVC (harmless, next deploy recreates it)"
# The check in step 4 passed while the old copy still ran; now only the new one can answer.
if [ "$(site_code)" != 200 ]; then
    echo "site does not answer 200 with the old copy stopped: starting $LIVE_SVC and pointing nginx back" >&2
    compose start "$LIVE_SVC" >/dev/null 2>&1; write_active "$LIVE_PORT" && nginx_apply
    [ -n "$PREV" ] && echo "$PREV" > DEPLOYED_COMMIT
    exit 1
fi
echo "OK: $(git rev-parse --short "$TARGET") is live"
exit 0
