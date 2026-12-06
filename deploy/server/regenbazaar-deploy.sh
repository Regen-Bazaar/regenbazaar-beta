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
#   1. pulls the images CI built for this commit from GHCR (nothing is built here; the live copy keeps serving),
#   2. starts the copy that is NOT live on the new image (this also runs migrations),
#   3. waits until it answers 200 on its own port,
#   4. replaces the recorder (it is not user-facing),
#   5. rewrites regenbazaar-active.conf, `nginx -t`, graceful reload, checks the site through nginx,
#   6. stops the old copy after a short grace period.
# Until step 5 completes nothing user-visible has changed, so a failed health check, a cancelled job or
# a dropped SSH connection at any earlier point leaves the old copy serving. A failure undoes whatever
# was already changed (see rollback). Which copy is live is read from the nginx file, never guessed.
#
# Restarts only `web`/`web_alt` and `recorder` (compose starts postgres/ipfs and re-runs migrate
# as their dependencies). The indexers are left alone: recreating them restarts a Ponder sync.
# Images: ghcr.io/regen-bazaar/regenbazaar-web:<sha> and regenbazaar-build:<sha>, pushed by the `images` job in
# .github/workflows/ci.yml for the commit this script resolves from origin/main. No image for that sha = refuse.
# Already live (same sha, containers on those images) = print the OK line and exit without touching anything.
# No contract deploys, no on-chain transactions, no prune (old images of OUR two repositories are removed by tag).
# Rollback puts the previous code back but not the database: keep migrations additive (the new copy
# migrates while the old one still serves, so a migration must also work for the old code).
set -euo pipefail

DIR=/root/regenbazaar
REMOTE=https://github.com/Regen-Bazaar/regenbazaar-beta.git
REG=ghcr.io/regen-bazaar
ACTIVE=/etc/nginx/regenbazaar-active.conf
SITE=app.regenbazaar.com
LOG=/var/log/regenbazaar-deploy.log
GRACE=15
PULL_TRIES=${PULL_TRIES:-45}   # x 20 s: a newer push may still be building its images

exec 9>/run/lock/regenbazaar-deploy.lock
flock -w 1800 9 || { echo "another deploy still running after 30 min" >&2; exit 1; }
# No wait for the server-wide heavy-job lock: a deploy only pulls images (light), it builds nothing.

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

# Images for the commit being deployed (compose reads these two variables, see docker-compose.yml).
export WEB_IMAGE="$REG/regenbazaar-web:$TARGET" BUILD_IMAGE="$REG/regenbazaar-build:$TARGET"
img_id()  { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }
cont_img() { docker inspect -f '{{.Image}}' "$1" 2>/dev/null || true; }

# No-op guard: this commit is already live on these exact images.
if [ "$TARGET" = "$PREV" ]; then
    w=$(img_id "$WEB_IMAGE"); b=$(img_id "$BUILD_IMAGE")
    if [ -n "$w" ] && [ -n "$b" ] && [ "$(cont_img "regenbazaar_$LIVE_SVC")" = "$w" ] \
       && [ "$(cont_img regenbazaar_recorder)" = "$b" ] && [ "$(site_code)" = 200 ]; then
        echo "OK: $(git rev-parse --short "$TARGET") is live"
        exit 0
    fi
fi

# Undo only what this run already changed. Runs on every exit that is not a finished deploy
# (failed health check, set -e, SSH dropped, job cancelled).
STATE_CHECKED_OUT=0; STATE_IDLE_STARTED=0; STATE_RECORDER=0; STATE_FLIPPED=0; DONE=0
rollback() {
    set +e +o pipefail
    # After a cancelled job the SSH pipe is dead: every echo to it fails, so each message is also appended to $LOG,
    # and SIGPIPE is ignored (see below) so a failed echo cannot cut the undo short.
    say() { echo "$@" >&2 2>/dev/null; echo "$@" >>"$LOG" 2>/dev/null; return 0; }
    say "==> deploy of $TARGET failed, undoing"
    if [ "$STATE_FLIPPED" = 1 ]; then
        write_active "$LIVE_PORT" && nginx_apply
        say "    nginx points at $LIVE_SVC ($LIVE_PORT) again"
    fi
    if [ "$STATE_RECORDER" = 1 ]; then
        BUILD_IMAGE=regenbazaar_build:rollback compose up -d --no-build --pull never --no-deps recorder
        say "    recorder back on the previous image"
    fi
    if [ "$STATE_IDLE_STARTED" = 1 ]; then
        compose rm -sf "$IDLE_SVC" >/dev/null 2>&1
    fi
    if [ "$STATE_CHECKED_OUT" = 1 ] && [ -n "$PREV" ]; then
        git checkout -q -f -B main "$PREV"
    fi
    say "ROLLED BACK: the previous copy ($LIVE_SVC, ${PREV:-unknown commit}) is still live (site answers $(site_code))"
}
on_exit() { local rc=$?; [ "$DONE" = 1 ] || rollback; exit $rc; }
# Output may go to a dead SSH pipe after a cancel: log into a file from then on, run the EXIT trap (rollback), stop.
on_signal() { exec >>"$LOG" 2>&1; exit 1; }
trap on_exit EXIT
# A dead SSH pipe (cancelled job) must not kill the script mid-undo: ignore SIGPIPE, a failed write then just fails.
trap '' PIPE
trap on_signal HUP INT TERM

# --- 1. pull the images CI built for this commit (live copy untouched) ---
git checkout -q -f -B main "$TARGET"
STATE_CHECKED_OUT=1
# Fast way back for the recorder: the image its running container uses right now (tagged so compose can name it).
rec_img=$(cont_img regenbazaar_recorder)
[ -n "$rec_img" ] && docker tag "$rec_img" regenbazaar_build:rollback
pull_image() {  # pull_image <ref>: retried, because the images of a push that just landed may still be building
    local i err
    for i in $(seq 1 "$PULL_TRIES"); do
        err=$(docker pull -q "$1" 2>&1 >/dev/null) && return 0
        log "    $1 not available yet (try $i/$PULL_TRIES): $(echo "$err" | tail -1)"
        sleep 20
    done
    echo "REFUSING: image $1 does not exist (CI did not build $TARGET, or the package is not public)" >&2
    return 1
}
pull_image "$WEB_IMAGE"
pull_image "$BUILD_IMAGE"

# --- 2. start the idle copy on the new image (runs migrations as its dependency) ---
compose rm -sf "$IDLE_SVC" >/dev/null 2>&1 || true
if [ -n "$(ss -Hltn "sport = :$IDLE_PORT")" ]; then
    echo "REFUSING: 127.0.0.1:$IDLE_PORT is taken by something else" >&2; exit 1
fi
STATE_IDLE_STARTED=1
compose up -d --no-build --pull never "$IDLE_SVC"
healthy "$IDLE_PORT"

# --- 3. recorder (not user-facing) ---
if [ -n "$rec_img" ]; then STATE_RECORDER=1; fi
compose up -d --no-build --pull never --no-deps recorder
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

# --- 6. remove old images of OUR two repositories (keep the newest 3 and the previous commit); never a prune ---
cleanup_images() (
    set +e +o pipefail
    local repo tag
    for repo in regenbazaar-web regenbazaar-build; do
        docker image ls "$REG/$repo" --format '{{.Tag}}' | grep -E '^[0-9a-f]{40}$' | tail -n +4 \
        | while read -r tag; do
            [ "$tag" = "$TARGET" ] || [ "$tag" = "$PREV" ] || docker rmi "$REG/$repo:$tag" >/dev/null 2>&1
        done
    done
)
cleanup_images || true
echo "OK: $(git rev-parse --short "$TARGET") is live"
exit 0
