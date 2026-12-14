---
name: verify
description: Short check that app.regenbazaar.com runs the merged main commit and works - version, public pages, containers, purchase record freshness. Run after every deploy (ship-it step 6) and whenever asked "check that everything works". Read-only, under 2 minutes.
---

# verify: is the live app the merged main, and does it work

Run it when the deploy job of `.github/workflows/ci.yml` on main has finished (its log ends with
`OK: <sha> is live`). Waiting for the deploy is not part of verify.

Four layers, in order, stop at the first failure. Every check prints `PASS` or `FAIL` with the real
answer next to it. The last line is `verify: PASS <short sha>` or `verify: FAIL <layer>: <what>`.
Say "verified, working" only after PASS. On FAIL use the rollback in `ship-it` (step 6).

## Never in this skill

- No `.claude/launch.json`, no dev server, no `next start`, no Docker or Playwright on the Mac.
  All checks go to the public site and, read-only, through `ssh lp`.
- Never run `regenbazaar-watchdog.sh`, in any mode. With `RB_DRY=1` it still writes its own state,
  and the real watchdog then stays silent on the next outage.
- No wallet signatures, no sign-ins, no transactions, no contract deploys, no writes to the database.
- No restarts, no `docker compose`, no deploy by hand. A deploy happens only by merging to main.

## What each layer checks

1. **version.** Blue/green deploy: the live web copy is `regenbazaar_web` or `regenbazaar_web_alt`,
   whichever is running (the other one is stopped and keeps the previous image). Exactly one may run.
   Its image tag must equal `origin/main`, and the latest `ci.yml` run on main must be
   `completed success` for that same sha (the run includes the deploy job). The deploy job has no
   path filters and runs on every push to main, so the live tag never legitimately lags main.
2. **pages.** `/`, `/marketplace`, `/sitemap.xml`, `/api/auth/me` answer 200 with the expected
   content (`<title>` and no error page; `<urlset`; JSON with `"mode"`). `/marketplace` is built from
   the database on every request, so it also checks the database.
3. **processes.** Running: the live web copy, `regenbazaar_recorder`, `regenbazaar_postgres`,
   `regenbazaar_ipfs`, `regenbazaar_indexer`, `regenbazaar_indexer_rh`. The live web log of the last
   10 minutes has no lines with `ERROR`, `Traceback` or `Error:`. Two recurring Next.js messages are
   known, not failures: `Server Reference ID did not match` (scanners probing random action ids) and
   `Failed to find Server Action` (a browser still holding the previous build right after a deploy).
   Both appear on a healthy site every day; verify prints their count as `KNOWN` and the report lists
   them. Do not fix them as part of verify.
4. **recorder.** `select max(updated_at) from record_cursors` in `regenbazaar_postgres`, in a
   read-only transaction. The recorder container reads all three networks and moves these cursors
   every `RECORD_INTERVAL_SECONDS` (60) even when nothing new happened, so the value shows that the
   recorder, the network RPCs and the database all work. Threshold: 300 seconds.
   Why 300: measured 14.12.2026, consecutive updates were 62 s apart, and the table keeps only the
   latest value (no history to look back on). In the last day the only gap was the recorder restart
   during the 06:46 UTC deploy, under a minute. 300 s is about five missed cycles: a deploy restart
   never trips it, a stalled recorder does within five minutes.
5. **tests.** Not run here; `ci.yml` runs them (with `forge test`) before every deploy. Only if a test
   failed in CI: a test that fails and passes on rerun, with no cause found in one attempt, is removed
   in its own commit that explains why, plus a line in the project's known-issues file kept outside
   this public repo. No reruns "until it passes". Tests of contracts, signatures and sign-in are never
   removed; they are fixed. Three failed attempts on the same problem: stop and report to Paul.

## Run

From the repo checkout (worktree is fine). `EXPECT` defaults to `origin/main`; set it only to test the
failure path (`EXPECT=0000000000000000000000000000000000000000`). No `verify: PASS` line at the end
means FAIL. Keep `ssh -n` in the block: a plain `ssh` reads the rest of the script from stdin and the
run ends silently after the first remote call.

```bash
bash <<'VERIFY'
set -u
REPO=Regen-Bazaar/regenbazaar-beta
SITE=https://app.regenbazaar.com
START=$SECONDS
fail() { echo "FAIL $1"; echo "verify: FAIL $1"; echo "($((SECONDS-START)) s)"; exit 1; }

git fetch -q origin main
EXPECT=${EXPECT:-$(git rev-parse origin/main)}

# 1. version
web=$(ssh -n lp 'for c in regenbazaar_web regenbazaar_web_alt; do [ "$(docker inspect -f "{{.State.Running}}" $c 2>/dev/null)" = true ] && echo "$c $(docker inspect -f "{{.Config.Image}}" $c)"; done')
n=$(printf '%s\n' "$web" | grep -c .)
[ "$n" = 1 ] || fail "version: $n web copies running: $(echo $web)"
LIVE=${web%% *}; TAG=${web##*:}
[ "$TAG" = "$EXPECT" ] || fail "version: $LIVE runs ${TAG:0:7}, expected ${EXPECT:0:7}"
echo "PASS version: $LIVE image ${TAG:0:7} = ${EXPECT:0:7}"
run=$(gh api "repos/$REPO/actions/workflows/ci.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.head_sha) \(.status) \(.conclusion)"')
[ "$run" = "$EXPECT completed success" ] || fail "version: last ci.yml on main is '$run'"
echo "PASS version: ci.yml on main ${EXPECT:0:7} completed success"

# 2. pages
for p in / /marketplace /sitemap.xml /api/auth/me; do
  out=$(curl -s --max-time 20 -w '\n%{http_code}' "$SITE$p")
  code=${out##*$'\n'}; body=${out%$'\n'*}
  [ "$code" = 200 ] || fail "pages: $p answered $code"
  case $p in
    /sitemap.xml) grep -q '<urlset' <<<"$body" ;;
    /api/auth/me) grep -q '"mode"' <<<"$body" ;;
    *) grep -q '<title>' <<<"$body" && ! grep -qiE 'Application error|Internal Server Error' <<<"$body" ;;
  esac || fail "pages: $p answered 200 without the expected content"
  echo "PASS pages: $p 200"
done

# 3. processes
running=$(ssh -n lp 'docker ps --filter name=regenbazaar_ --format "{{.Names}}"')
for c in "$LIVE" regenbazaar_recorder regenbazaar_postgres regenbazaar_ipfs regenbazaar_indexer regenbazaar_indexer_rh; do
  grep -qx "$c" <<<"$running" || fail "processes: $c is not running"
done
echo "PASS processes: 6 containers running ($LIVE live)"
KNOWN_RE='Server Reference ID did not match|Failed to find Server Action'
hits=$(ssh -n lp "docker logs --since 10m $LIVE 2>&1" | grep -E 'ERROR|Traceback|Error:')
errs=$(grep -vE "$KNOWN_RE" <<<"$hits" | grep .)
[ -z "$errs" ] || fail "processes: $LIVE log, last 10 min: $(head -1 <<<"$errs" | cut -c1-160)"
grep -oE "$KNOWN_RE" <<<"$hits" | sort | uniq -c | while read -r k m; do echo "KNOWN $LIVE log: $k x $m"; done
echo "PASS processes: $LIVE log has no new errors for 10 min"

# 4. recorder (read-only transaction)
age=$(ssh -n lp "docker exec -e PGOPTIONS='-c default_transaction_read_only=on' regenbazaar_postgres sh -c 'psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -At -c \"select extract(epoch from now() - max(updated_at))::int from record_cursors\"'")
case $age in ''|*[!0-9]*) fail "recorder: could not read record_cursors ('$age')" ;; esac
[ "$age" -le 300 ] || fail "recorder: record_cursors last moved $age s ago (limit 300)"
echo "PASS recorder: record_cursors moved $age s ago (limit 300)"

echo "verify: PASS ${EXPECT:0:7}"
echo "($((SECONDS-START)) s)"
VERIFY
```
