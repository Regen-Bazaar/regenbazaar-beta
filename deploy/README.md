# Deploy — Regen Bazaar beta (isolated stack on the HelpRent VPS)

> Status: **code-ready, not yet validated on a Docker host.** The web build, standalone output, and
> migration runner are verified locally; the container images and nginx wiring are validated only on
> first real deploy. Do a dry recon before `up`.

The stack is fully namespaced `regenbazaar_*` and reaches the public internet only through a new host
nginx server block. It must not touch HelpRent's containers, ports, nginx blocks, volumes, or files.

## What runs
| Service | Container | Exposure |
|---|---|---|
| Next.js web (standalone) | `regenbazaar_web` | `127.0.0.1:${WEB_PORT}` only → host nginx proxies the subdomain |
| Postgres 16 | `regenbazaar_postgres` | internal `regenbazaar_net` only (no host port) |
| Migrations (one-shot) | `regenbazaar_migrate` | runs Drizzle migrations, then exits; `web` waits for success |

Network `regenbazaar_net`, volume `regenbazaar_pgdata`. The on-chain layer (contracts, EAS, indexer)
and embedded-wallet onboarding are **not** in this stack yet — they are gated on the funded deployer key.

## Step 0 — Recon (before anything; AFFECTS ALL PROJECTS if ignored)
```sh
ss -tlnp                       # confirm chosen WEB_PORT (default 8010) is free; HelpRent uses 8002/8003
docker ps -a                   # confirm no name clash with regenbazaar_*; do NOT touch app_whatsapp_*
docker network ls              # regenbazaar_net must not already exist under another project
ls /etc/nginx/sites-enabled/   # confirm the subdomain isn't already served
df -h && free -m               # confirm headroom (Postgres volume + Node runtime)
```
Never run a global `docker system/volume/network/image prune` on this shared host.

## Step 1 — Configure
```sh
cd /root/regenbazaar           # our isolated dir (separate from /root/helprentbot)
cp deploy/.env.example deploy/.env
# edit deploy/.env: strong POSTGRES_PASSWORD, a free WEB_PORT, ANTHROPIC_API_KEY / DEEPSEEK_API_KEY (optional)
```

## Step 2 — Build & start (migrations run automatically, then web)
```sh
cd deploy
docker compose --env-file .env up -d --build
docker compose logs -f migrate   # expect "migrations applied" then exit 0
docker compose ps                # regenbazaar_web healthy, listening on 127.0.0.1:${WEB_PORT}
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8010/   # expect 200
```

## Step 3 — Host nginx + TLS (new block only; never edit HelpRent's)
```sh
sudo cp deploy/nginx/regenbazaar.conf.example /etc/nginx/sites-available/regenbazaar.conf
# edit: set server_name to your subdomain and proxy_pass port to match WEB_PORT
sudo ln -s /etc/nginx/sites-available/regenbazaar.conf /etc/nginx/sites-enabled/regenbazaar.conf
sudo nginx -t                    # MUST pass before reload
sudo systemctl reload nginx
sudo certbot --nginx -d app.regenbazaar.com   # issue TLS; certbot adds the 443 block + redirect
```
Point the subdomain's DNS A record at the VPS before running certbot.

## Verify
- `docker ps` shows the new containers are **only** `regenbazaar_*`; HelpRent's `app_whatsapp_*` untouched.
- `ss -tlnp` shows our port bound on `127.0.0.1` only (not `0.0.0.0`).
- `https://<subdomain>/` returns 200 over TLS; submit → score → verify flow works end-to-end.
- HelpRent sites (helprentphangan.com, test.helprentphangan.com) still respond — compare before/after.

## Update a running deploy
Merge to `main`. After CI passes, the `images` job builds two images on a GitHub runner and pushes them to GHCR
tagged with the commit sha: `ghcr.io/regen-bazaar/regenbazaar-web:<sha>` (runtime) and
`ghcr.io/regen-bazaar/regenbazaar-build:<sha>` (used by recorder, migrate and the indexers). The `NEXT_PUBLIC_*`
build values come from repo variables (Settings -> Variables; public by nature). Then the `deploy` job SSHes in
with a key that can only run `/usr/local/sbin/regenbazaar-deploy` (source: `deploy/server/regenbazaar-deploy.sh`).
That script fetches `origin/main` into `/root/regenbazaar`, then switches **without downtime** and **without
building anything**: pulls the two images for that sha (refuses if they do not exist; waits up to 15 min for a push
whose images are still building), starts the idle copy (`web` on `WEB_PORT` or `web_alt` on `WEB_PORT_ALT`, default
8014) on the new image, waits for 200 on its port, replaces `recorder`, rewrites `/etc/nginx/regenbazaar-active.conf`
(the one line nginx's `regenbazaar_app` upstream includes), runs `nginx -t`, reloads nginx gracefully, checks the
site through nginx, stops the old copy and prints `OK: <sha> is live`. Nothing user-visible changes before the
nginx reload, so a failed health check, a cancelled or timed-out job or a dropped SSH connection leaves the old
copy serving; whatever was already changed is undone (recorder back on its previous image, idle copy removed,
checkout back on the live commit). Re-running a deploy of a sha that is already live (same sha, containers on those
images, site 200) prints the OK line and changes nothing. Indexers, Postgres and IPFS are not recreated. A manual
run: Actions -> CI -> Run workflow on `main`.

Images: compose reads `WEB_IMAGE` and `BUILD_IMAGE` (the script sets them to the sha tags); without them it falls
back to the local `regenbazaar_web:latest` / `regenbazaar_build:latest`, so a hand build
(`docker compose --env-file .env up -d --build web recorder`) still works. The packages are private (the organization
does not allow public ones); the server pulls with a classic token that has only `read:packages`, stored by
`docker login ghcr.io` in `/root/.docker/config.json` (token note `regenbazaar-server-ghcr-pull`, no expiry; revoke it
in GitHub -> Settings -> Developer settings and deploys stop with `unauthorized`, the old copy keeps serving; to
renew: create a new token and `docker login ghcr.io -u <user> --password-stdin` as root). No secrets are in the
images: `.dockerignore` keeps `.env`/`.git` out, keys arrive at run time from `deploy/.env`. After a successful deploy the script removes old tags of `regenbazaar-web` and
`regenbazaar-build` only (keeps the newest 3 and the previous commit); it never runs a prune. Rollback to an older
sha: `docker pull` its two images, or redeploy that commit's merge by reverting on `main`.

Which copy is live: `cat /etc/nginx/regenbazaar-active.conf` (port 8012 = `regenbazaar_web`, 8014 = `regenbazaar_web_alt`);
the other one is stopped. Never `docker compose up -d web` by hand: it would start the stopped copy next to the live one.
For logs or `docker exec` use the container of the live port.

On the server by hand (same thing): `sudo /usr/local/sbin/regenbazaar-deploy`.

One-time setup of the switch (already done on the server 06.12.2026): in `/etc/nginx/sites-available/regenbazaar.conf`
add the `upstream regenbazaar_app { include /etc/nginx/regenbazaar-active.conf; }` block and
`proxy_pass http://regenbazaar_app;` (see `deploy/nginx/regenbazaar.conf.example`), create the active file with the
current port, `nginx -t`, reload. The deploy script refuses to run without the file.

Changing the server script: edit `deploy/server/regenbazaar-deploy.sh`, merge, then on the server
`sudo install -o root -g root -m 0755 <file> /usr/local/sbin/regenbazaar-deploy`. A PR alone does not change
what the deploy key runs.

Deploy key: line `gha-deploy-regenbazaar` in `~lpadmin/.ssh/authorized_keys`, with
`restrict,command="sudo -n /usr/local/sbin/regenbazaar-deploy"`. Revoke by deleting that line. Repo secrets:
`DEPLOY_SSH_KEY` (private key) and `DEPLOY_KNOWN_HOSTS` (pinned ed25519 host key of 169.58.27.199).

## Purchase record job (`regenbazaar_recorder`)
Reads edition events (bought, transferred, retired) from the sale and tRWI contracts of every network into
`edition_events`, recalculates `holdings`, and repeats every `RECORD_INTERVAL_SECONDS`. It only reads the chain,
holds no key and writes only its own three tables, which can be rebuilt from the chain at any time.
```sh
cd deploy
docker compose --env-file .env up -d --build web recorder             # deploy web and the job together
docker compose --env-file .env logs --tail 20 recorder                # one line per run that found something
docker compose --env-file .env run --rm recorder pnpm --filter web record status
docker compose --env-file .env run --rm recorder pnpm --filter web record wallet 0x<address>
docker compose --env-file .env run --rm recorder pnpm --filter web record rebuild --yes   # empty and read again
```
The first start reads each network from the block its contracts were deployed at (a few minutes on public
connections). When a network moves to new contracts, add them to `apps/web/src/lib/purchase-record/contracts.ts`.

## Rollback / teardown (scoped to this stack only)
```sh
docker compose down                 # stop + remove our containers + network (keeps the data volume)
docker compose down -v              # IRREVERSIBLE: also deletes regenbazaar_pgdata (all off-chain data)
```
`down` targets only services in this compose project — it does not affect HelpRent.

## Secrets (never commit; server-side only)
`POSTGRES_PASSWORD`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, and later the deployer/LLM/storage keys live only in
`deploy/.env` on the server. `deploy/.env` is git-ignored. The browser never receives any of them.
