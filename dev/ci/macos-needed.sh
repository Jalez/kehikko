#!/usr/bin/env bash
# Whether a change needs the macOS test job: prints `true` or `false`, and a line
# on stderr saying why.
#
#   dev/ci/macos-needed.sh <base-ref> [label…]      (HEAD_REF=<ref> to judge another head than HEAD)
#
# On a pull request only, macOS runs when the change can behave differently there:
#   - the pull request has the `macos` label;
#   - it touches the toolchain or CI: package.json, bun.lock, bunfig.toml,
#     tsconfig.json, the workflows that run the tests (ci.yml, test.yml), any *.sh;
#   - a line it adds or removes (outside Markdown) mentions the platform: process.platform,
#     darwin, win32, launchctl, LaunchAgents, osascript, lsof, ps -o, sysctl,
#     vm_stat, /Library/, or `open -a`.
# Otherwise ubuntu alone. Main always runs both (test.yml), and a macOS failure
# there opens a `red-main` issue within minutes (red-main.yml).
set -euo pipefail
base=$1; shift || true
for label in "$@"; do
  if [ "$label" = macos ]; then echo "the pull request has the macos label" >&2; echo true; exit 0; fi
done
changed=$(git diff --name-only --diff-filter=AM "$base"..."${HEAD_REF:-HEAD}")
toolchain=$(printf '%s\n' "$changed" | grep -E '^(package\.json|bun\.lock|bunfig\.toml|tsconfig\.json|\.github/workflows/(ci|test)\.yml)$|\.sh$' | head -3 || true)
if [ -n "$toolchain" ]; then echo "it touches the toolchain or CI: $(echo $toolchain)" >&2; echo true; exit 0; fi
marker='process\.platform|darwin|win32|launchctl|LaunchAgents|osascript|\blsof\b|\bps -o|sysctl|vm_stat|/Library/|open -a'
platform=$(git diff -U0 "$base"..."${HEAD_REF:-HEAD}" -- . ':(exclude)*.md' | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' | grep -oE "$marker" | sort -u | head -3 || true)
if [ -n "$platform" ]; then echo "a changed line names the platform: $(echo $platform)" >&2; echo true; exit 0; fi
echo "nothing platform-specific: ubuntu only" >&2
echo false
