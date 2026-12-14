#!/usr/bin/env bash
# Require `ci / result` (and keep `release-note`) on Jalez/kehikko's main, in
# place of the two `test (…)` jobs it requires today.
#
#   dev/ci/require-host-checks.sh            dry run: prints what it would change, changes nothing
#   dev/ci/require-host-checks.sh --apply    makes the change
#
# `ci / result` (.github/workflows/ci.yml) passes only when test (ubuntu and
# macOS), the three browser shards and every visual job passed. Before it,
# main required only `release-note` and `test (ubuntu-latest)` / `test
# (macos-latest)`, so kehikko#603 merged with a browser shard red.
#
# RUN RIGHT AFTER the pull request that adds ci.yml merges. From that merge on,
# `test (…)` reports as `test / test (…)`, so a pull request waits for the old
# names until this runs; before that merge, `ci / result` does not exist yet.
# That pull request itself needs the old names waived (an admin merge), since
# it no longer reports them.
#
# Idempotent. It changes only the required status checks of main's branch
# protection; reviews, admins, pushes and the rulesets are left as read.
# `--admins` also turns on "include administrators", so an admin merge cannot
# skip a red check either (off today).
set -euo pipefail

REPO=Jalez/kehikko
WANT=('release-note' 'ci / result')
APPLY=0
ADMINS=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --admins) ADMINS=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

now=$(gh api "repos/$REPO/branches/main/protection/required_status_checks" --jq '[.contexts[]] | sort | join(", ")')
want=$(printf '%s\n' "${WANT[@]}" | sort | paste -sd, - | sed 's/,/, /g')
admins=$(gh api "repos/$REPO/branches/main/protection/enforce_admins" --jq .enabled)

echo "main requires now:  $now"
echo "main should require: $want"
echo "include administrators: $admins$([ "$ADMINS" = 1 ] && echo ' → true')"

if [ "$now" = "$want" ] && { [ "$ADMINS" = 0 ] || [ "$admins" = true ]; }; then
  echo "Nothing to change."
  exit 0
fi

if [ "$APPLY" != 1 ]; then
  echo "Dry run: nothing changed. Run with --apply to make it so."
  exit 0
fi

body=$(printf '%s\n' "${WANT[@]}" | jq -R . | jq -sc '{strict: false, contexts: .}')
gh api -X PATCH "repos/$REPO/branches/main/protection/required_status_checks" --input - <<<"$body" >/dev/null
echo "CHANGED: main requires $(gh api "repos/$REPO/branches/main/protection/required_status_checks" --jq '[.contexts[]] | sort | join(", ")')"
if [ "$ADMINS" = 1 ] && [ "$admins" != true ]; then
  gh api -X POST "repos/$REPO/branches/main/protection/enforce_admins" >/dev/null
  echo "CHANGED: include administrators is on"
fi
