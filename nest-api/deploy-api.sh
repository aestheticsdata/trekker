#!/usr/bin/env bash
# Deploys the Trekker API. Same shape as its sibling apps': rsync into a fresh release
# directory, atomic switch keeping the previous version as a backup, install and
# build on the server, pm2 reload, with automatic rollback if anything fails
# after the switch.
#
# Usage: ./deploy-api.sh [deploy|rollback]

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../scripts/deploy-common.sh
source "$SCRIPT_DIR/../scripts/deploy-common.sh"

load_deploy_config

REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
API_ROOT="$TREKKER_REMOTE_ROOT"

# ZEU-93. The one rollback, as a file on ks-b: this script's own auto-rollback, `./deploy-api.sh rollback`
# and Zeus's post-deploy verification all run it. Rewritten on every deploy by `install_rollback_script`.
ROLLBACK_SCRIPT_REMOTE="$API_ROOT/rollback-api.sh"

# The deployed unit is the whole pnpm workspace, not just nest-api/.
#
# The sibling apps ship one package because each of their halves is an independent
# pnpm root with its own lockfile. Trekker is a single workspace, so the
# lockfile and the workspace manifest live at the repo root — send only
# nest-api/ and `pnpm install --frozen-lockfile` has nothing to work from.
#
#   $NEST_DIR   the workspace root on the server
#   $APP_DIR    the API package inside it, which is what PM2 runs
NEST_DIR="$API_ROOT/api"
APP_DIR="$NEST_DIR/nest-api"
NEST_BACKUP_DIR="$API_ROOT/api.bak"
NEST_RELEASES_DIR="$API_ROOT/api-releases"
# How many releases stay under $NEST_RELEASES_DIR after a successful switch. The directory
# is history only — what is live is a copy of a release, not a link into it — so
# pruning it can never touch what is served. Nothing bounded it before TRE-149,
# where Trekker's had reached 86 entries. This one is emptied by its own switch
# and holds nothing between deploys; the bound is for the day that changes.
KEEP_RELEASES="${KEEP_RELEASES:-2}"
ECOSYSTEM_FILE="$SCRIPT_DIR/ecosystem.config.js"

# ZEU-93. Writes `rollback-api.sh` on ks-b with this script's paths resolved into it: the restore,
# then the reload. Written to a temporary name and moved, so Zeus never runs half a file.
install_rollback_script() {
  ssh "$TREKKER_DEPLOY_HOST" \
    NEST_DIR="$NEST_DIR" \
    NEST_BACKUP_DIR="$NEST_BACKUP_DIR" \
    API_ROOT="$API_ROOT" \
    REMOTE_PATH="$REMOTE_PATH" \
    TARGET="$ROLLBACK_SCRIPT_REMOTE" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
TMP="$TARGET.tmp.$$"
{
  echo '#!/usr/bin/env bash'
  echo '# Written by deploy-api.sh on every deploy (ZEU-93) - do not edit it here, edit the script.'
  echo '# Restores the previous api release and reloads it: run by the deploy on failure, by'
  echo '# ./deploy-api.sh rollback, and by Zeus when a release degrades.'
  echo 'set -Eeuo pipefail'
  echo 'export PATH="$HOME/.npm-global/bin:$HOME/.local/share/pnpm:/usr/local/bin:/usr/bin:/bin:$PATH"'
  printf 'NEST_DIR=%q\n' "$NEST_DIR"
  printf 'NEST_BACKUP_DIR=%q\n' "$NEST_BACKUP_DIR"
  printf 'API_ROOT=%q\n' "$API_ROOT"
  printf 'REMOTE_PATH=%q\n' "$REMOTE_PATH"
  cat << 'BODY'
cd "$API_ROOT"
[ -d "$NEST_BACKUP_DIR" ] || { echo "❌ ERROR: no backup at $NEST_BACKUP_DIR" >&2; exit 1; }
rm -rf "$NEST_DIR"
mv "$NEST_BACKUP_DIR" "$NEST_DIR"
echo "✅ API rollback done (restored from backup)"
export PATH="$REMOTE_PATH:$PATH"
cd "$API_ROOT"
command -v pm2 >/dev/null 2>&1 || { echo "❌ ERROR: pm2 not found on the server" >&2; exit 1; }
pm2 startOrReload ecosystem.config.js --env production --update-env
pm2 save

# `pm2 save` copies the resolved environment — master key included — into
# dump.pm2, and writes it with the daemon's umask rather than this shell's, so
# setting umask here would not reach it (TRE-54). Tightened after the fact,
# which is second best and stated as such: the file exists readable for the
# instant between the save and this line.
chmod 600 "$HOME/.pm2/dump.pm2" 2>/dev/null || true
echo "previous api release restored and reloaded"
BODY
} > "$TMP"
chmod 700 "$TMP"
mv "$TMP" "$TARGET"
EOF
}

# Restores the previous release and reloads — by running the file above, never steps of its own.
remote_rollback() {
  install_rollback_script && ssh "$TREKKER_DEPLOY_HOST" "bash '$ROLLBACK_SCRIPT_REMOTE'"
}

restart_pm2() {
  ssh "$TREKKER_DEPLOY_HOST" \
    API_ROOT="$API_ROOT" \
    REMOTE_PATH="$REMOTE_PATH" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
export PATH="$REMOTE_PATH:$PATH"
cd "$API_ROOT"
command -v pm2 >/dev/null 2>&1 || { echo "❌ ERROR: pm2 not found on the server" >&2; exit 1; }
pm2 startOrReload ecosystem.config.js --env production --update-env
pm2 save

# `pm2 save` copies the resolved environment — master key included — into
# dump.pm2, and writes it with the daemon's umask rather than this shell's, so
# setting umask here would not reach it (TRE-54). Tightened after the fact,
# which is second best and stated as such: the file exists readable for the
# instant between the save and this line.
chmod 600 "$HOME/.pm2/dump.pm2" 2>/dev/null || true
EOF
}

# The pnpm version is deliberately not written down here. Each project pins it
# in package.json ("packageManager") and both machines switch to that version on
# their own. What this guards is the *baseline* pnpm — the binary that performs
# the switch. A server baseline older than this machine's may not honour the pin
# at all, in which case the build would quietly run on the wrong pnpm.
#
# npm_config_manage_package_manager_versions=false bypasses the pin: without it
# both sides would report the pinned version and the comparison would prove
# nothing. It has to be the environment variable — the equivalent
# `--config.manage-package-manager-versions=false` flag is silently ignored
# here, because the version switch happens before flags are parsed.
check_pnpm_baseline() {
  local local_v remote_v oldest

  local_v=$(npm_config_manage_package_manager_versions=false pnpm -v 2>/dev/null) || {
    echo "❌ ERROR: pnpm not found on this machine" >&2
    exit 1
  }

  remote_v=$(ssh "$TREKKER_DEPLOY_HOST" \
    'export PATH="$HOME/.local/share/pnpm:$PATH"; npm_config_manage_package_manager_versions=false pnpm -v' \
    2>/dev/null) || {
    echo "❌ ERROR: pnpm not found on the server" >&2
    exit 1
  }

  oldest=$(printf '%s\n%s\n' "$local_v" "$remote_v" | sort -V | head -1)
  if [ "$remote_v" != "$local_v" ] && [ "$oldest" = "$remote_v" ]; then
    echo "❌ ERROR: the server's pnpm ($remote_v) is older than this machine's ($local_v)." >&2
    echo "   Update pnpm on the server before deploying." >&2
    exit 1
  fi

  log "➡️  pnpm baseline — local $local_v / server $remote_v"
}

deploy() {
  # First: before the EXIT trap, so a refused deploy leaves this checkout as it
  # was, and before the pnpm check, which already goes to the server.
  require_clean_tree
  # Local build output and node_modules go on exit, success or failure — see deploy-common.sh.
  trap 'clean_local_build "$SCRIPT_DIR" "$SCRIPT_DIR/node_modules/.*nest\.js start" dist coverage' EXIT
  check_pnpm_baseline
  cd "$SCRIPT_DIR"
  # Setup problems before readiness problems: "you haven't configured this" is a
  # different kind of failure from "you're not ready to ship", and hitting them
  # one at a time across two runs is needless.
  [ -f "$ECOSYSTEM_FILE" ] || die "Missing $ECOSYSTEM_FILE — copy ecosystem.config.example.js and fill it in. It is not committed."
  # Before the ERR trap below, and before anything reaches the server: a failing
  # check must read as "nothing was uploaded", not as a deploy that rolled back.
  run_preflight_checks
  compute_release_metadata
  zeus_init "api"
  ZEUS_ROLLBACK_SCRIPT="$ROLLBACK_SCRIPT_REMOTE"
  # ZEU-93. A release that ADDS a migration changes the schema under the code before it. Counted over
  # the shipped range; unknown without a base, which Zeus reads as "may have migrated".
  ZEUS_MIGRATIONS_APPLIED=""
  if [ -n "${ZEUS_BASE_HASH:-}" ] && git -C "$SCRIPT_DIR" cat-file -e "${ZEUS_BASE_HASH}^{commit}" 2>/dev/null; then
    ZEUS_MIGRATIONS_APPLIED=$(git -C "$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)" diff --name-only --diff-filter=A "${ZEUS_BASE_HASH}..HEAD" -- "nest-api/prisma/migrations" | grep -c . || true)
  fi
  # ZEU-93. Only paths in it, so it can go in before anything changes on ks-b.
  install_rollback_script

  local NEST_RELEASE_REMOTE="$NEST_RELEASES_DIR/$RELEASE_NAME"
  local SWITCH_DONE="false"

  on_error() {
    log "❌ ERROR: API deployment failed at line $1"
    if [[ "$SWITCH_DONE" == "true" ]]; then
      log "↩️  Auto rollback: restoring previous API"
      if remote_rollback; then
        log "✅ Auto rollback succeeded — reloading pm2"
        restart_pm2 || log "❌ pm2 reload after rollback failed, check the server"
        # `rolled_back`, not `failed` — the distinction is the whole reason the
        # registry has three statuses: the deploy did fail, and the box is serving
        # exactly what it served before.
        zeus_report "rolled_back" "deploy failed at line $1 — previous release restored" || true
      else
        log "❌ Auto rollback failed, manual intervention required"
        zeus_report "failed" "deploy failed at line $1 — rollback failed too" || true
      fi
    else
      log "ℹ️  No rollback needed: production was not modified yet"
      zeus_report "failed" "deploy failed at line $1 — production was not modified" || true
    fi
  }
  trap 'on_error $LINENO' ERR

  log "➡️  Preparing release directory"
  ssh "$TREKKER_DEPLOY_HOST" \
    NEST_RELEASES_DIR="$NEST_RELEASES_DIR" \
    NEST_RELEASE_REMOTE="$NEST_RELEASE_REMOTE" \
    API_ROOT="$API_ROOT" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
mkdir -p "$API_ROOT" "$NEST_RELEASES_DIR"
rm -rf "$NEST_RELEASE_REMOTE"
mkdir -p "$NEST_RELEASE_REMOTE"
EOF

  # From the repo root: the lockfile, pnpm-workspace.yaml and every package's
  # package.json have to be present or --frozen-lockfile refuses to run.
  log "➡️  Syncing workspace sources"
  # And whatever git ignores, which rsync does not read on its own (TRE-151).
  # The hand-kept list above is a list somebody has to remember to add to, and
  # twice now nobody did: `.mock/` wrote 60 GB of zeros onto the server
  # (TRE-149), and `credentials-trekker.txt` sat in 88 copies under the deploy
  # root for four weeks. The excludes stay — they also name things git tracks
  # that the server must not receive — and they stay *first*, so a `!` line in a
  # .gitignore can never re-admit one of them.
  #
  # ⚠️ rsync takes the FIRST matching rule; git takes the LAST. So a `!` negation
  # only rescues a file that no earlier line already matched. One tracked file
  # falls in that gap today — `front/.env.test.local.example`, matched by
  # `.env.*` long before its own `!` line — and it stops shipping. Nothing on
  # the server reads it. A tracked file rescued by a late `!` would go the same
  # way silently, so check with `rsync -an --out-format='%n'` before relying on
  # one reaching a release.
  rsync -az --delete \
    --exclude=".git" \
    --exclude="node_modules" \
    --exclude="dist" \
    --exclude=".next" \
    --exclude="out" \
    --exclude="generated" \
    --exclude=".env" \
    --exclude="deploy.env" \
    --exclude=".DS_Store" \
    --exclude="ecosystem.config.js" \
    --filter=':- .gitignore' \
    "$REPO_ROOT/" "$TREKKER_DEPLOY_HOST:$NEST_RELEASE_REMOTE/"

  # The PM2 config lives above the app directory so it survives the release
  # swap, which is why it is copied separately rather than left where rsync put
  # it. It holds TREKKER_MASTER_KEY in clear, which decrypts every stored SSH
  # credential, so the deploy owns its mode as well as its content (TRE-54).
  #
  # Written through a temp file rather than `scp`: the mode has to be right at
  # the moment the content lands, and `scp` onto an existing path leaves
  # whatever mode that path already had. `umask 077` creates the temp private,
  # and `mv` carries that mode onto the destination in one step, so there is no
  # window where the key sits readable.
  log "➡️  Syncing ecosystem.config.js"
  ssh "$TREKKER_DEPLOY_HOST" \
    "umask 077 && cat > '$API_ROOT/.ecosystem.config.js.tmp' \
      && chmod 600 '$API_ROOT/.ecosystem.config.js.tmp' \
      && mv '$API_ROOT/.ecosystem.config.js.tmp' '$API_ROOT/ecosystem.config.js'" \
    < "$ECOSYSTEM_FILE"

  # Asserted, not assumed. This is the kind of thing that is fixed once and
  # regresses quietly, and the deploy is the only moment anything looks at it.
  log "➡️  Checking the key is not readable beyond its owner"
  ssh "$TREKKER_DEPLOY_HOST" API_ROOT="$API_ROOT" 'bash -s' << 'EOF'
set -Eeuo pipefail
mode=$(stat -c '%a' "$API_ROOT/ecosystem.config.js")
[ "$mode" = "600" ] || { echo "❌ ERROR: ecosystem.config.js is $mode, expected 600" >&2; exit 1; }
echo "✅ ecosystem.config.js is $mode"
EOF

  log "➡️  Atomic release switch"
  ssh "$TREKKER_DEPLOY_HOST" \
    NEST_DIR="$NEST_DIR" \
    NEST_BACKUP_DIR="$NEST_BACKUP_DIR" \
    NEST_RELEASE_REMOTE="$NEST_RELEASE_REMOTE" \
    API_ROOT="$API_ROOT" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
cd "$API_ROOT"
[ -f "$NEST_RELEASE_REMOTE/package.json" ] || { echo "❌ ERROR: release looks empty" >&2; exit 1; }

# Nothing to carry forward into the release: configuration lives in
# ecosystem.config.js at $API_ROOT, which sits outside the directory being
# swapped and so survives on its own.

rm -rf "$NEST_BACKUP_DIR"
[ -d "$NEST_DIR" ] && mv "$NEST_DIR" "$NEST_BACKUP_DIR"
mv "$NEST_RELEASE_REMOTE" "$NEST_DIR"
echo "✅ New API release activated"
EOF

  SWITCH_DONE="true"

  log "➡️  Installing and building on the server"
  ssh "$TREKKER_DEPLOY_HOST" \
    NEST_DIR="$NEST_DIR" \
    APP_DIR="$APP_DIR" \
    REMOTE_PATH="$REMOTE_PATH" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
export PATH="$REMOTE_PATH:$PATH"
# This IS production. Without it, prisma.config.ts's loadEnv() thinks it is in
# development and demands the dev ecosystem.config.js, which rightly does not
# exist inside the deployed package.
export NODE_ENV=production
command -v pnpm >/dev/null 2>&1 || { echo "❌ ERROR: pnpm not found on the server" >&2; exit 1; }
cd "$NEST_DIR"
# --no-prod explicitly: the build needs the Prisma CLI and the Nest CLI, which
# are devDependencies, and the NODE_ENV=production above would otherwise skip
# them. Spelt --prod=false until TRE-145 — pnpm 12's CLI takes no value for
# --prod and refuses the whole command rather than ignoring the argument, so
# the old spelling failed the deploy before anything was installed.
# --filter keeps the front's dependencies out of this install.
pnpm install --frozen-lockfile --filter ./nest-api --no-prod
pnpm --filter ./nest-api build
EOF

  # Migrations run against the new code, before pm2 serves it. `migrate deploy`
  # only applies what is already in the repo — it never generates, never resets
  # and never prompts, which is what makes it the production verb.
  #
  # MySQL DDL is not transactional: a migration that fails midway leaves the
  # database part-applied, and the code rollback below cannot undo that. Check
  # `prisma migrate status` before re-running.
  log "➡️  Applying migrations"
  ssh "$TREKKER_DEPLOY_HOST" \
    APP_DIR="$APP_DIR" \
    API_ROOT="$API_ROOT" \
    REMOTE_PATH="$REMOTE_PATH" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
export PATH="$REMOTE_PATH:$PATH"
# Same reason as the build step: loadEnv() must be a no-op here.
export NODE_ENV=production
cd "$APP_DIR"

# This runs outside PM2, so it does not inherit PM2's environment. Rather than
# keep a second copy of DATABASE_URL in a .env beside it — two values that must
# agree, with nothing checking that they do — read it out of the same ecosystem
# file PM2 uses. A migration applied to one database while the app talks to
# another is not a failure you notice quickly.
DATABASE_URL=$(node -e "
  const url = require('$API_ROOT/ecosystem.config.js').apps[0].env_production.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL missing from ecosystem.config.js'); process.exit(1); }
  process.stdout.write(url);
")
export DATABASE_URL

pnpm exec prisma migrate deploy
EOF

  log "➡️  Reloading pm2"
  restart_pm2

  # Fail the deploy if the thing that just shipped cannot answer. A deploy that
  # reports success while the API is down is the failure mode worth preventing.
  log "➡️  Verifying /api/health"
  ssh "$TREKKER_DEPLOY_HOST" \
    API_PORT="$TREKKER_API_PORT" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
body=""
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  body=$(curl -fsS --max-time 5 "http://127.0.0.1:$API_PORT/api/health" 2>/dev/null || true)

  # Read `status`, not the HTTP code. The endpoint answers 200 even when a
  # dependency is down, on purpose: it names the broken one in the body rather
  # than collapsing every failure into a 503 that cannot say which (see
  # health.service.ts). So "it answered" is not the check — an API that cannot
  # reach MySQL serves no login, no host list and no session, which is down by
  # every measure this step exists to catch.
  case "$body" in
    *'"status":"ok"'*)
      echo "✅ health: $body"
      exit 0
      ;;
  esac
  sleep 2
done

if [ -n "$body" ]; then
  echo "❌ ERROR: API is up but degraded after 20s: $body" >&2
else
  echo "❌ ERROR: API did not answer /api/health after 20s" >&2
fi
exit 1
EOF

  trap - ERR

  # After the switch and the health check, and non-fatal: a prune that failed
  # must not turn a deploy that worked into one that reports failure. Release
  # names carry their timestamp, so newest-first order is a reverse sort, and
  # what gets removed is everything after the first N of it.
  log "➡️  Pruning releases, keeping the last $KEEP_RELEASES"
  ssh "$TREKKER_DEPLOY_HOST" \
    RELEASES_DIR="$NEST_RELEASES_DIR" \
    KEEP="$KEEP_RELEASES" \
    'bash -s' << 'EOF' || log "⚠️  Release pruning skipped (non-fatal)"
set -Eeuo pipefail
cd "$RELEASES_DIR"
# `find` exits 0 on an empty directory; `ls release-*` exits 2 there, which under
# pipefail aborted this block before it said anything. Empty is the normal state
# wherever the switch moves the release into place instead of pointing at it.
removed=0
while read -r old; do
  if rm -rf -- "$old"; then echo "🗑  $old"; removed=$((removed + 1)); else echo "⚠️  could not remove $old" >&2; fi
done < <(find . -mindepth 1 -maxdepth 1 -name 'release-*' -printf '%f\n' | sort -r | tail -n +"$((KEEP + 1))")
echo "✅ $removed removed, $(find . -mindepth 1 -maxdepth 1 -name 'release-*' | wc -l) kept"
EOF

  write_deploy_log "$ZEUS_ROLE" || log "⚠️  Deploy changelog update skipped (non-fatal)"
  zeus_report "success" || log "⚠️  The deploy registry was not told about this deploy (non-fatal)"

  log "✅ API deployed on port $TREKKER_API_PORT"
  log "ℹ️  Previous version: $NEST_BACKUP_DIR"
  log "ℹ️  Rollback with: ./deploy-api.sh rollback"
}

rollback() {
  log "↩️  Manual rollback"

  # Reported for the same reason an automatic one is: it changes what is live,
  # and the registry's whole claim is to know which build each service is
  # serving. It
  # ships no commits and names no release — what it restores is whatever was in
  # the backup directory, and this script never learns its name.
  ZEUS_ROLE="api"
  ZEUS_STARTED_AT=$(date -u +%FT%TZ)
  ZEUS_STARTED_EPOCH=$(date +%s)
  ZEUS_REPORT_COMMITS="false"

  if ! remote_rollback; then
    zeus_report "failed" "manual rollback failed — the box needs looking at" || true
    die "Rollback failed. Check the server."
  fi
  restart_pm2
  zeus_report "rolled_back" "manual rollback — the previous release is live again" || true
  log "✅ Previous API version is live again"
}

case "${1:-deploy}" in
  deploy) deploy ;;
  rollback) rollback ;;
  *) echo "Usage: $0 [deploy|rollback]"; exit 1 ;;
esac
