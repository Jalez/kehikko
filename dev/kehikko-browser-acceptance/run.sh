#!/usr/bin/env bash
# Run in a disposable hosted CI job, with Bun 1.4.4 and Node 22 on PATH.
set -euo pipefail

if [[ $# != 3 ]]; then
  echo 'usage: bash run.sh HOST_GIT CLAUDE_GIT KIT_GIT' >&2
  exit 2
fi
fixture="$(cd "$(dirname "$0")" && pwd)"
scratch="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/inbox-acceptance.XXXXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT

snapshot() {
  local repository="$1" revision="$2" tree="$3"
  git -C "$repository" cat-file -e "$revision^{commit}"
  mkdir -p "$tree"
  git -C "$repository" archive "$revision" | tar -xf - -C "$tree"
}

host="$scratch/host"
claude="$scratch/claude"
kit="$scratch/kit"
snapshot "$1" 3cba4091b5b4a7d0ae23aaf62e66585816139839 "$host"
snapshot "$2" 41cbc8febd797c680527e1955ef3dbe81cb0aeec "$claude"
snapshot "$3" 928d52bb4a93bb8f02673aa89f092cbe6823b826 "$kit"

cp "$fixture/host.html" "$host/acceptance-host.html"
cp "$fixture/host.tsx" "$host/acceptance-host.tsx"
cp "$fixture/claude.html" "$claude/acceptance-claude.html"
cp "$fixture/receiver.html" "$claude/acceptance-receiver.html"
cp "$fixture/receiver.ts" "$claude/acceptance-receiver.ts"

export PLAYWRIGHT_BROWSERS_PATH="$scratch/browsers"
export BUN_INSTALL_CACHE_DIR="$scratch/bun-cache"
# The host locks a public dependency with a git+ssh URL. Use HTTPS inside this job.
export GIT_CONFIG_COUNT=2
export GIT_CONFIG_KEY_0='url.https://github.com/.insteadOf' GIT_CONFIG_VALUE_0='git@github.com:'
export GIT_CONFIG_KEY_1='url.https://github.com/.insteadOf' GIT_CONFIG_VALUE_1='ssh://git@github.com/'
(cd "$host" && bun install --frozen-lockfile --ignore-scripts)
(cd "$claude" && bun install --frozen-lockfile --ignore-scripts)
# Use the requested combined distribution while resolving its external dependencies
# through Claude's locked installation. Replacing the complete package avoids mixed builds.
mv "$claude/node_modules/kehikot-agent-kit" "$scratch/kit-from-lock"
mkdir "$claude/node_modules/kehikot-agent-kit"
cp "$kit/package.json" "$claude/node_modules/kehikot-agent-kit/"
cp -R "$kit/dist" "$claude/node_modules/kehikot-agent-kit/"
(cd "$host" && node node_modules/playwright-core/cli.js install --with-deps chromium webkit)
for engine in chromium webkit; do
  BROWSER="$engine" node "$fixture/drive.mjs" "$host" "$claude"
done
