#!/usr/bin/env bash
# Shared by deploy-api.sh and deploy-front.sh. Sourced, never executed directly.
#
# Everything that names real infrastructure comes from deploy.env, which is not
# committed — this repo is public (TRE-5). The scripts themselves stay generic.

set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() {
  echo "[$(date +'%Y-%m-%d %H:%M:%S')] $*"
}

die() {
  echo "❌ ERROR: $*" >&2
  exit 1
}

# Loads deploy.env and checks every required variable is present. Failing here,
# before anything touches the server, is the whole point.
load_deploy_config() {
  local config="$REPO_ROOT/deploy.env"

  [ -f "$config" ] || die "Missing $config — copy deploy.env.example and fill it in."

  set -a
  # shellcheck source=/dev/null
  source "$config"
  set +a

  local missing=()
  for var in TREKKER_DEPLOY_HOST TREKKER_REMOTE_ROOT TREKKER_FRONT_PORT TREKKER_API_PORT; do
    [ -n "${!var:-}" ] || missing+=("$var")
  done

  if [ ${#missing[@]} -gt 0 ]; then
    die "deploy.env is missing: ${missing[*]}"
  fi

  if [[ "$TREKKER_DEPLOY_HOST" == *"host.example.com"* ]]; then
    die "deploy.env still holds the placeholder host. Set TREKKER_DEPLOY_HOST to your server."
  fi

  # The VALUE only, never a whole `export PATH=...` statement.
  #
  # These are handed to ssh as `ssh host VAR=value 'bash -s'`, and ssh flattens
  # its arguments into one command string that the remote shell re-parses. A
  # value containing a space is split there: `REMOTE_PATH_EXPORT=export` and
  # `PATH=...` become two separate assignments, and the later `eval "$VAR"` runs
  # a bare `export`, which prints the entire environment instead of setting
  # anything. A colon-separated path list has no spaces, so it survives intact.
  REMOTE_PATH="${TREKKER_REMOTE_PATH:-/usr/local/bin:/usr/bin:/bin:/usr/sbin}"

  # Deploy reporting to the fleet's deploy registry (optional). These name the
  # two files ON THE SERVER that hold the ingest URL and the shared token, in
  # the order that app's own API resolves them — its pm2 ecosystem file first,
  # its .env second. The values
  # are read on the box and used on the box: the token never travels, never
  # lands in this repo, and never appears on an ssh command line where `ps`
  # would show it. With neither file named, deploys work and go unreported.
  ZEUS_ECOSYSTEM_FILE="${TREKKER_ZEUS_ECOSYSTEM_FILE:-}"
  ZEUS_ENV_FILE="${TREKKER_ZEUS_ENV_FILE:-}"
  # Trekker's slug in the port registry. The app's public name, so unlike
  # the paths above it is safe as a committed default.
  ZEUS_APP_NAME="${TREKKER_ZEUS_APP_NAME:-trekker}"
}

# Release naming, shared so the API and front folders sort together by date.
compute_release_metadata() {
  GIT_HASH=$(git rev-parse --short HEAD 2>/dev/null || echo "no-git")
  GIT_BRANCH_RAW=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "no-branch")
  GIT_BRANCH=${GIT_BRANCH_RAW//\//-}
  GIT_BRANCH=${GIT_BRANCH// /_}
  RELEASE_NAME="release-$(date +'%Y%m%d-%H%M%S')-${GIT_BRANCH}-${GIT_HASH}"
}

# The only branch a deploy ships. Not overridable: a flag that skips the guard is how a tree nobody
# pushed goes live.
DEPLOY_BRANCH="main"

# Refuses to deploy anything but the tip of origin/$DEPLOY_BRANCH, and says which
# state it hit: dirty, unpushed or stale (ZEU-59). It is what makes every label
# this script writes true.
#
# rsync sends the working directory and skips .git, so uncommitted edits ship.
# Meanwhile the release directory name, the changelog on the server and the
# deploy report all take their commit from `git rev-parse HEAD` — so deploying
# a dirty tree puts three confident labels on the box naming a commit whose
# content is not what is running, and the version that IS running exists nowhere
# in git. "What is live?" then has an answer that is wrong rather than missing,
# which is the worse of the two.
#
# A HEAD that was never pushed ships commits the next deploy silently removes,
# and a HEAD behind origin silently reverts what landed meanwhile.
#
# This had an override once. It was removed on purpose: a flag that makes the
# records lie is not a convenience. Commit, merge, pull — that is the whole of it.
require_clean_tree() {
  cd "$REPO_ROOT"

  local dirty
  dirty=$(git status --porcelain)
  if [ -n "$dirty" ]; then
    echo "❌ ERROR: refusing to deploy — dirty: the working tree has uncommitted changes:" >&2
    printf '%s\n' "$dirty" >&2
    echo "   Commit or clean these first." >&2
    exit 1
  fi

  # Without a fetch, origin/$DEPLOY_BRANCH is only what this checkout last heard. A failure is fatal
  # on purpose: a deploy needs the network anyway, so this is never the moment to guess.
  if ! git fetch --quiet origin "$DEPLOY_BRANCH"; then
    echo "❌ ERROR: refusing to deploy — could not fetch origin/$DEPLOY_BRANCH to compare against." >&2
    exit 1
  fi

  local head remote state
  head=$(git rev-parse HEAD)
  remote=$(git rev-parse FETCH_HEAD)
  [ "$head" = "$remote" ] && return 0

  if git merge-base --is-ancestor "$remote" "$head"; then
    state="unpushed: HEAD has commits that are not on origin/$DEPLOY_BRANCH"
  elif git merge-base --is-ancestor "$head" "$remote"; then
    state="stale: HEAD is behind origin/$DEPLOY_BRANCH"
  else
    state="unpushed and stale: HEAD and origin/$DEPLOY_BRANCH have diverged"
  fi
  echo "❌ ERROR: refusing to deploy — $state:" >&2
  echo "   local  $head" >&2
  echo "   remote $remote" >&2
  echo "   Deploy from an up-to-date $DEPLOY_BRANCH." >&2
  exit 1
}

# ---------------------------------------------------------------------------
# Pre-deploy checks (TRE-20 §5)
#
# These were specified as a GitHub Actions job. Trekker has no CI and is not
# getting one, so they live here instead — which is the better home anyway: CI
# gates what reaches the remote, this gates what reaches the server, and those
# are only the same thing on a repo where nobody ever deploys from a laptop.
#
# Everything runs locally and before the first byte is uploaded. A check that
# ran after the atomic switch would be a rollback trigger, not a gate.
#
# There is deliberately no flag to skip the whole thing. A `rollback` runs none
# of it: it ships nothing new, and refusing to restore a known-good release
# because a test is red would be the failure mode inverted.
# ---------------------------------------------------------------------------

# Where a passing run is recorded, so deploying both halves does not run the
# whole suite twice. Inside .git, which is never rsynced and never committed.
PREFLIGHT_MARKER="$REPO_ROOT/.git/trekker-preflight"
# Long enough to cover deploying the API and then the front, short enough that
# it is never the reason something stale ships.
PREFLIGHT_TTL_SECONDS=1800

# What the checks were run against. A clean tree is identified by its commit; a
# dirty one cannot be identified at all, so it never matches and always re-runs.
#
# A deploy never sees the dirty case — `require_clean_tree` has already stopped
# it. `pnpm verify:gate` does, since it runs the gate against a tree it has just
# broken on purpose, and a marker written there would let a later deploy skip
# checks that were never run on that code.
preflight_fingerprint() {
  if [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
    printf 'dirty'
  else
    git -C "$REPO_ROOT" rev-parse HEAD
  fi
}

preflight_already_passed() {
  local fingerprint="$1" recorded when now

  [ -f "$PREFLIGHT_MARKER" ] || return 1
  [ "$fingerprint" != "dirty" ] || return 1

  read -r recorded when < "$PREFLIGHT_MARKER" 2>/dev/null || return 1
  [ "$recorded" = "$fingerprint" ] || return 1

  now=$(date +%s)
  [ $(( now - when )) -lt "$PREFLIGHT_TTL_SECONDS" ] || return 1
}

# `gitleaks git` walks every commit, which is the sweep that matters on a public
# repo: a secret committed once and removed later is still published. Not having
# the tool is not a pass — it is the check not running — so it refuses, names
# the fix, and offers the same shape of override the dirty-tree check does.
preflight_scanner_available() {
  command -v gitleaks >/dev/null 2>&1 && return 0

  if [ "${TREKKER_ALLOW_UNSCANNED:-0}" = "1" ]; then
    log "⚠️  gitleaks not installed — history sweep SKIPPED by TREKKER_ALLOW_UNSCANNED=1"
    return 1
  fi

  die "gitleaks is not installed, so the history sweep cannot run.
     brew install gitleaks
   This repo is public and holds SSH credentials; the sweep is the last gate
   before a deploy. Override with TREKKER_ALLOW_UNSCANNED=1 if you have just
   swept it another way."
}

run_preflight_checks() {
  local fingerprint output status=0
  fingerprint=$(preflight_fingerprint)

  if preflight_already_passed "$fingerprint"; then
    log "✅ Pre-deploy checks already passed for this commit — skipping"
    return 0
  fi

  # The previous deploy deleted the local dependencies (`clean_local_build`);
  # past the skip above, because a commit already checked needs none.
  ensure_local_deps

  # `next build` and `next dev` generate .next/types/validator.ts, which imports
  # every route file — and leave it behind when a route is deleted, so the next
  # `tsc --noEmit` fails on a page that no longer exists. Derived state, freely
  # regenerated by Next, and dropping it here is the difference between a gate
  # that refuses for a real reason and one that refuses because of an artifact
  # from an hour ago.
  rm -rf "$REPO_ROOT/front/.next/types"

  # The fast checks only. No local `pnpm build`: the server builds the release
  # anyway and a build that fails there stops the deploy before the switch, so a
  # second, slower build here gated nothing the server does not (the owner's
  # call, 2026-11-08: these are demos, not critical systems).
  local -a names=("lint" "typecheck" "tests")
  local -a commands=("pnpm lint" "pnpm typecheck" "pnpm test")

  if preflight_scanner_available; then
    names+=("secret sweep")
    commands+=("pnpm scan:history")
  fi

  local index
  for index in "${!names[@]}"; do
    log "➡️  Pre-deploy: ${names[$index]}"
    output=$(mktemp)

    # Not `set -e`'s job: the ERR trap installed by deploy() would report a
    # failed deploy upstream before this has said which check failed and why.
    if ! ( cd "$REPO_ROOT" && eval "${commands[$index]}" ) > "$output" 2>&1; then
      status=1
      echo "--- ${commands[$index]} ---" >&2
      tail -40 "$output" >&2
      echo "---" >&2
      rm -f "$output"
      die "Pre-deploy check failed: ${names[$index]}. Nothing was uploaded.
   Re-run it on its own with: ${commands[$index]}"
    fi

    rm -f "$output"
  done

  [ "$status" -eq 0 ] || return 1

  # Recorded only for a clean tree: "dirty" identifies nothing, so a marker
  # written for it would let the next deploy skip checks on different code.
  if [ "$fingerprint" != "dirty" ]; then
    printf '%s %s\n' "$fingerprint" "$(date +%s)" > "$PREFLIGHT_MARKER"
  fi

  log "✅ Pre-deploy checks passed"
}

# The lint, type and test checks run against local dependencies, which the
# previous deploy deleted (`clean_local_build`). Reinstalled for the whole
# workspace from the root lockfile, exactly, and only when missing. The
# workspace root holds pnpm's store, so its node_modules is the one that says
# whether an install is there; front/ and nest-api/ only hold links into it.
ensure_local_deps() {
  if [ ! -d "$REPO_ROOT/node_modules" ]; then
    log "➡️  Installing local dependencies for the pre-deploy checks"
    ( cd "$REPO_ROOT" && pnpm install --frozen-lockfile > /dev/null ) || die "pnpm install failed. Nothing was uploaded."
  fi
}

# Every dev server this workspace runs: `pnpm dev` starts both. The workspace
# root's node_modules backs all of them, so it goes only when none is running.
# Matched on the path of this checkout's own binaries — the real command lines
# are `node <pkg>/node_modules/.bin/../next/dist/bin/next dev` and
# `node <pkg>/node_modules/.bin/../@nestjs/cli/bin/nest.js start --watch`, so a
# bare "nest start" never matches and a bare "next dev" matches any project's.
WORKSPACE_DEV_PATTERN="$REPO_ROOT/.*node_modules/.*(next dev|nest\.js start)"

# The laptop is short on disk: a deploy leaves no build output behind, whether
# it succeeds or not. Nothing here builds locally any more (the server does),
# but a `next build`, a `nest build`, a coverage run or a demo-film take from an
# earlier session leaves hundreds of MB behind.
#
#   clean_local_build <package dir> <dev-server pattern> <build dir>...
#
# The pattern is a `pgrep -f` regex qualified by the package's own path, e.g.
# "$SCRIPT_DIR/node_modules/.*next dev".
#
# Deletes the named build folders of one package and its node_modules, then the
# workspace root's node_modules. A dev server matching the pattern lives in that
# package's build output and node_modules (`next dev` in `.next/dev`, `nest
# start --watch` in `dist`), so both are kept while one runs; the root's is kept
# while any of the workspace's runs. `nest-api/generated` (the Prisma client)
# is never named: typecheck needs it and nothing regenerates it on install.
# The demo film (`front/e2e/demo/out`) is a product, not build output.
#
# Set on EXIT by each deploy script, so it runs after a failure too.
clean_local_build() {
  # The ERR trap must not report the deploy a second time from in here.
  trap - ERR
  local dir="$1" dev_pattern="$2" target
  shift 2
  local freed=()
  local dev_running="false"
  pgrep -f "$dev_pattern" > /dev/null 2>&1 && dev_running="true"

  if [ "$dev_running" = "true" ]; then
    log "ℹ️  a dev server is running from ${dir##*/}: its build output and node_modules kept"
  else
    for target in "$@" node_modules; do
      if [ -d "$dir/$target" ]; then
        freed+=("$(du -sh "$dir/$target" 2>/dev/null | cut -f1 || true) ${dir##*/}/$target")
        rm -rf -- "${dir:?}/$target"
      fi
    done
  fi

  if pgrep -f "$WORKSPACE_DEV_PATTERN" > /dev/null 2>&1; then
    log "ℹ️  a dev server is running: the workspace's root node_modules kept"
  elif [ -d "$REPO_ROOT/node_modules" ]; then
    freed+=("$(du -sh "$REPO_ROOT/node_modules" 2>/dev/null | cut -f1 || true) node_modules")
    rm -rf -- "${REPO_ROOT:?}/node_modules"
  fi

  [ ${#freed[@]} -gt 0 ] && log "🧹 Local build output removed: ${freed[*]}"
  return 0
}

# Prepends this deploy's commits (and TRE tickets) to the changelog kept on the
# server. Always called as `write_deploy_log || log ...`: a changelog hiccup must
# never fail, or roll back, an otherwise successful deploy.
write_deploy_log() {
  local app="$1"
  local log_dir="$TREKKER_REMOTE_ROOT/deploy-logs"
  local log_file="$log_dir/deploys-$app.txt"
  local marker="$log_dir/.last-$app"
  local full_hash when prev_hash tickets commits entry_tmp
  local -a range

  full_hash=$(git rev-parse HEAD)
  when=$(date +'%Y-%m-%d %H:%M:%S')

  # Resolved once per run, in zeus_init, before anything writes — this very
  # function moves the marker at the end of a successful deploy, so reading it
  # again here after a redeploy would measure the range from the wrong base.
  # The deploy report counts its commits from the same value, which is the
  # other reason there is exactly one resolution.
  prev_hash="${ZEUS_BASE_HASH:-}"
  if [ -n "$prev_hash" ]; then
    range=("${prev_hash}..HEAD")
  else
    range=(-n 10 HEAD)
  fi

  # One git-log call captured into a variable: no `| grep -q` on a pipe git may
  # SIGPIPE, which would trip pipefail.
  commits=$(git log --no-merges --pretty=format:'  %h  %ad  %s' --date=short "${range[@]}")
  tickets=$(printf '%s\n' "$commits" \
    | grep -oiE 'TRE-[0-9]+' | tr 'a-z' 'A-Z' | sort -t- -k2,2n -u | paste -sd ',' - | sed 's/,/, /g' || true)

  entry_tmp=$(mktemp)
  {
    echo "=== $when · branch $GIT_BRANCH_RAW · deploy $GIT_HASH ==="
    [ -n "$tickets" ] && echo "Tickets: $tickets"
    [ -z "$prev_hash" ] && echo "  (first recorded deploy — baseline: last 10 commits, not full history)"
    if [ -n "$commits" ]; then
      printf '%s\n' "$commits"
    else
      echo "  (no new commit — redeploy of $GIT_HASH)"
    fi
    echo
  } > "$entry_tmp"

  # Commit messages travel as file content over scp, never interpolated into a
  # shell command — a commit message is attacker-adjacent input on a public repo.
  ssh "$TREKKER_DEPLOY_HOST" "mkdir -p '$log_dir'"
  scp -q "$entry_tmp" "$TREKKER_DEPLOY_HOST:$log_dir/.entry.tmp"
  ssh "$TREKKER_DEPLOY_HOST" \
    LOG_DIR="$log_dir" \
    LOG_FILE="$log_file" \
    MARKER="$marker" \
    FULL_HASH="$full_hash" \
    'bash -s' << 'EOF'
set -Eeuo pipefail
touch "$LOG_FILE"
cat "$LOG_DIR/.entry.tmp" "$LOG_FILE" > "$LOG_FILE.new"
mv "$LOG_FILE.new" "$LOG_FILE"
rm -f "$LOG_DIR/.entry.tmp"
printf '%s\n' "$FULL_HASH" > "$MARKER"
EOF
  rm -f "$entry_tmp"
}

# ---------------------------------------------------------------------------
# Deploy reporting to the fleet's deploy registry. The contract is that app's
# own docs/reporting/README.md; the shape is a sibling app's deploy scripts,
# which are the fleet's worked example. Three
# rules, none optional: reporting must never fail the deploy (every step is
# `|| true` and callers ignore the return value), fire-and-forget with a 2s
# timeout and no retries, and the payload travels as a FILE — commit messages
# contain quotes, backticks and `$`, so interpolating one into a shell command
# is either invalid JSON or a command substitution.
# ---------------------------------------------------------------------------

# The commit the previous deploy shipped — the base of this deploy's commit
# range, for both the changelog and the report. Marker on the server first, a
# TREKKER_SINCE override second, empty third — which both consumers read as
# "no baseline, fall back to the last ten commits".
resolve_base_hash() {
  local marker="$TREKKER_REMOTE_ROOT/deploy-logs/.last-$ZEUS_ROLE"
  local base
  base=$(ssh "$TREKKER_DEPLOY_HOST" "cat '$marker' 2>/dev/null || true" 2>/dev/null || true)
  [ -z "$base" ] && base="${TREKKER_SINCE:-}"

  # A hash this checkout does not have is no baseline at all — a shallow clone,
  # or a marker left by a deploy from a branch since rewritten.
  if [ -n "$base" ] && ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
    base=""
  fi

  printf '%s' "$base"
}

# Gathers everything the report carries, called right after
# compute_release_metadata — early, so a deploy that fails at its very first
# step still reports something true. Not local to deploy(): the failure path
# reads these from the ERR trap.
zeus_init() {
  ZEUS_ROLE="$1"
  ZEUS_STARTED_AT=$(date -u +%FT%TZ)
  ZEUS_STARTED_EPOCH=$(date +%s)
  ZEUS_RELEASE="${RELEASE_NAME:-}"
  ZEUS_BRANCH="${GIT_BRANCH_RAW:-}"
  ZEUS_COMMIT=$(git rev-parse HEAD 2>/dev/null || true)
  ZEUS_BASE_HASH=$(resolve_base_hash)
}

# Escape a value for a JSON string literal. Applied to every interpolated field
# rather than the ones that look risky, so nothing here needs re-deciding; a
# malformed payload would be answered 400 and, every error on this path being
# swallowed, would vanish with no symptom. Backslash first — the reverse order
# would escape the backslashes this step adds.
json_escape() {
  local s="$1"
  s=${s//\\/\\\\}
  s=${s//\"/\\\"}
  s=${s//$'\t'/ }
  printf '%s' "$s"
}

# The commits this deploy ships, as a JSON array, newest first. With no
# baseline the last ten commits stand in for a range nobody can reconstruct —
# the same fallback the changelog uses. Messages are escaped in awk because it
# reads them a line at a time: `%s` is the subject line, so it cannot contain a
# newline, and splitting on the first two spaces is exact because neither a sha
# nor an ISO-8601 date contains one.
zeus_commits_json() {
  local -a range

  # A manual rollback restores a release rather than shipping one. Falling
  # through to the last-ten baseline would claim it delivered ten commits it
  # had nothing to do with.
  if [ "${ZEUS_REPORT_COMMITS:-true}" != "true" ]; then
    printf '[]'
    return 0
  fi

  if [ -n "${ZEUS_BASE_HASH:-}" ]; then
    range=("${ZEUS_BASE_HASH}..HEAD")
  else
    range=(-n 10 HEAD)
  fi

  git log --no-merges --pretty=format:'%H %aI %s' "${range[@]}" 2>/dev/null | awk '
    BEGIN { printf "["; first = 1 }
    NF >= 3 {
      sha = $1
      when = $2
      msg = substr($0, length(sha) + length(when) + 3)
      gsub(/\\/, "\\\\", msg)
      gsub(/"/, "\\\"", msg)
      gsub(/\t/, " ", msg)
      if (!first) printf ","
      printf "{\"sha\":\"%s\",\"authoredAt\":\"%s\",\"message\":\"%s\"}", sha, when, msg
      first = 0
    }
    END { printf "]" }'
}

# Tell the registry what this deploy did: `zeus_report <success|failed|rolled_back> [summary]`.
#
# The POST happens on the deploy host over ssh rather than from here: the
# endpoint is loopback-only and that app's nginx denies it from outside. The
# URL and token are read there too — see load_deploy_config.
zeus_report() {
  local status="$1"
  local summary="${2:-}"
  local commits payload remote_payload duration

  if [ -z "$ZEUS_ECOSYSTEM_FILE" ] && [ -z "$ZEUS_ENV_FILE" ]; then
    log "deploy-report: not sent — TREKKER_ZEUS_ECOSYSTEM_FILE / TREKKER_ZEUS_ENV_FILE not set in deploy.env"
    return 0
  fi

  commits=$(zeus_commits_json 2>/dev/null || echo "[]")
  duration=$(( ($(date +%s) - ${ZEUS_STARTED_EPOCH:-$(date +%s)}) * 1000 ))
  payload=$(mktemp)
  remote_payload="/tmp/.trekker-deploy-report.$$.json"

  {
    printf '{"app":"%s","role":"%s","status":"%s"' \
      "$(json_escape "$ZEUS_APP_NAME")" "$(json_escape "$ZEUS_ROLE")" "$(json_escape "$status")"
    printf ',"startedAt":"%s","durationMs":%s' "$(json_escape "${ZEUS_STARTED_AT}")" "$duration"
    [ -n "${ZEUS_RELEASE:-}" ] && printf ',"release":"%s"' "$(json_escape "$ZEUS_RELEASE")"
    [ -n "${ZEUS_COMMIT:-}" ] && printf ',"commit":"%s"' "$(json_escape "$ZEUS_COMMIT")"
    [ -n "${ZEUS_BRANCH:-}" ] && printf ',"branch":"%s"' "$(json_escape "$ZEUS_BRANCH")"
    [ -n "$summary" ] && printf ',"summary":"%s"' "$(json_escape "$summary")"
    # ZEU-93. Only a release that is now live has a rollback, and only the deploy knows whether it
    # changed the schema — absent, Zeus assumes it may have, and never rolls it back on its own.
    [[ "${ZEUS_MIGRATIONS_APPLIED:-}" =~ ^[0-9]+$ ]] && printf ',"migrationsApplied":%s' "$ZEUS_MIGRATIONS_APPLIED"
    [ "$status" = "success" ] && [ -n "${ZEUS_ROLLBACK_SCRIPT:-}" ] && printf ',"rollbackScript":"%s"' "$ZEUS_ROLLBACK_SCRIPT"
    printf ',"commits":%s}' "$commits"
  } > "$payload"

  scp -q "$payload" "$TREKKER_DEPLOY_HOST:$remote_payload" || { rm -f "$payload"; return 0; }
  rm -f "$payload"

  ssh "$TREKKER_DEPLOY_HOST" \
    ZEUS_ECOSYSTEM_FILE="$ZEUS_ECOSYSTEM_FILE" \
    ZEUS_ENV_FILE="$ZEUS_ENV_FILE" \
    PAYLOAD="$remote_payload" \
    'bash -s' << 'EOF' || true
set -uo pipefail

cleanup() { rm -f "$PAYLOAD"; }
trap cleanup EXIT

# One setting, looked for in the registry's pm2 ecosystem file first and its
# .env second. That order is not a preference, it is the order that app's API
# resolves them: pm2 injects env_production before Nest starts, and dotenv does
# not overwrite a variable that is already there. Reading the .env alone would
# present a token the API is not validating against the day the files disagree
# — a 401 on every report and no other symptom.
#
# Neither value is ever defaulted. A fallback URL would put its port in this
# repo, the one place a port reassignment cannot rewrite — and since every
# error below is swallowed, a stale default would fail quietly and forever.
#
# `\042` and `\047` are the double and single quote, so a value written either
# way is unwrapped without this needing quotes of its own inside a heredoc.
read_setting() {
  local key="$1" value=""

  if [ -f "$ZEUS_ECOSYSTEM_FILE" ]; then
    value=$(sed -n "s/.*${key}: *['\"]\([^'\"]*\)['\"].*/\1/p" "$ZEUS_ECOSYSTEM_FILE" 2>/dev/null | tail -1)
  fi

  if [ -z "$value" ] && [ -f "$ZEUS_ENV_FILE" ]; then
    value=$(sed -n "s/^${key}=//p" "$ZEUS_ENV_FILE" 2>/dev/null | tail -1 | tr -d '\042\047')
  fi

  printf '%s' "$value"
}

url=$(read_setting ZEUS_DEPLOY_INGEST_URL)
token=$(read_setting ZEUS_INGEST_TOKEN)

if [ -z "$url" ] || [ -z "$token" ]; then
  echo "deploy-report: not sent — ZEUS_DEPLOY_INGEST_URL or ZEUS_INGEST_TOKEN found in neither" \
    "$ZEUS_ECOSYSTEM_FILE nor $ZEUS_ENV_FILE"
  exit 0
fi

code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 \
  -X POST "$url" \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $token" \
  --data-binary @"$PAYLOAD" || true)

# 202 is the contract. Anything else is worth one line in the deploy output and
# nothing more — a deploy that shipped and could not say so still shipped.
[ "$code" = "202" ] || echo "deploy-report: not recorded (HTTP ${code:-none})"
EOF
}
