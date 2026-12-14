#!/usr/bin/env bash
# Run the performance benchmark (`dev/perf/bench.mjs`) on bee, from this Mac, and bring its results back.
# Browsers never start on the Mac; this is where Chromium and WebKit run.
#
#     dev/perf/bee-perf.sh <git-ref> [out dir]
#
# <git-ref> is a branch, tag or sha already pushed to Jalez/kehikko. On bee's Ubuntu it is fetched into a
# fresh `~/kehikko-ci/runs/perf-<sha>-<time>-<pid>/`, installed, and the benchmark runs there with its own
# HOME and TMPDIR. `results.json` and `summary.md` are copied to [out dir] (default
# `$TMPDIR/kehikko-perf/<run>`), and the run's directory is removed.
#
# BENCH=dev/perf/renders.mjs runs that drive instead (the page's renders and long tasks; PREVIEW=1 for the built page).
# BENCH=dev/switch-frames.drive.mjs runs the switch frame by frame (BROWSERS, SCHEMES). SWITCH=instant turns on
# Settings › Appearance › "Switch instantly" for either drive.
# Environment passed on to the benchmark: RUNS, ENGINES, IDLE_MS, SETTLE_MS, MODULES, ANATOMY, INJECT_CSS_B64
# (a stylesheet, base64, put on the page before the interactions), CALM_WAIT_MS (default here 900000: wait up
# to 15 min before each run for bee's load to fall, since another project's CI shares it) and CALM.
# BEE_TIMEOUT=s gives up after this many seconds (default 10800).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
. "$here/bee.sh"

ref="${1:-}"
[ -n "$ref" ] || { echo "usage: dev/perf/bee-perf.sh <git-ref> [out dir]" >&2; exit 2; }
[[ "$ref" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "not a ref: $ref" >&2; exit 2; }
repo="https://github.com/Jalez/kehikko.git"
if [[ "$ref" =~ ^[0-9a-f]{7,40}$ ]]; then sha="$ref"; else
  sha="$(git ls-remote "$repo" "refs/heads/$ref" "refs/tags/$ref" | head -1 | cut -f1)"
  [ -n "$sha" ] || { echo "$ref is not on $repo; push it first" >&2; exit 2; }
fi
run_id="perf-${sha:0:12}-$(date +%Y%m%d-%H%M%S)-$$"
out="${2:-${TMPDIR:-/tmp}/kehikko-perf/$run_id}"
mkdir -p "$out"
pass=()
CALM_WAIT_MS="${CALM_WAIT_MS:-900000}"
for name in BENCH SWITCH BROWSERS SCHEMES PREVIEW TRACE SPACES_TOP SPACES_UNDER RUNS ENGINES IDLE_MS SETTLE_MS MODULES ANATOMY INJECT_CSS_B64 INJECT_JS_B64 CALM_WAIT_MS CALM PROFILE_IDLE; do
  value="${!name:-}"
  [ -n "$value" ] || continue
  [[ "$value" =~ ^[A-Za-z0-9.,_=+/-]+$ ]] || { echo "$name: not a plain value: $value" >&2; exit 2; }
  pass+=("$name=$value")
done
echo "bee: perf at $ref ($sha) in ~/kehikko-ci/runs/$run_id ${pass[*]:-}"

remote() {
  bee_preamble
  printf 'RUN_ID=%q\nSHA=%q\nREPO=%q\nLIMIT=%q\n' "$run_id" "$sha" "$repo" "${BEE_TIMEOUT:-10800}"
  printf 'PASS=('
  [ "${#pass[@]}" -gt 0 ] && printf '%q ' "${pass[@]}"
  printf ')\n'
  cat <<'EOF'
RUN="$CI/runs/$RUN_ID"
mkdir -p "$RUN/home" "$RUN/tmp" "$RUN/out"
exec 9>"$RUN/.lock"
flock 9
export HOME="$RUN/home" TMPDIR="$RUN/tmp"
cd "$RUN"
git init -q src
cd src
git remote add origin "$REPO"
git fetch -q origin '+refs/heads/main:refs/remotes/origin/main'
git fetch -q origin "$SHA"
git checkout -q FETCH_HEAD
echo "bee: at $(git rev-parse HEAD) — $(git log -1 --format=%s)"
bun install --frozen-lockfile 2>&1 | tail -1
node_modules/.bin/playwright-core install chromium webkit >/dev/null
[ "${#PASS[@]}" -gt 0 ] && export "${PASS[@]}"
set +e
OUT="$RUN/out" timeout -k 30 "$LIMIT" node "${BENCH:-dev/perf/bench.mjs}" 2>&1 | tee "$RUN/out/run.log"
status=${PIPESTATUS[0]}
set -e
echo "bee: exit $status"
rm -rf "$RUN/src" "$RUN/tmp" "$RUN/home"
exit "$status"
EOF
}

set +e
remote | on_bee
status=${PIPESTATUS[1]}
set -e
{
  printf 'RUN="$HOME/kehikko-ci/runs/%s"\n' "$run_id"
  cat <<'EOF'
[ -d "$RUN/out" ] || exit 0
tar -C "$RUN/out" -czf - . 2>/dev/null | base64 -w0
rm -rf "$RUN"
EOF
} | on_bee | base64 -d | tar -C "$out" -xzf - 2>/dev/null || true
echo "bee: exit $status; results in $out"
exit "$status"
