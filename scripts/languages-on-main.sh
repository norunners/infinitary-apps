#!/usr/bin/env bash
# The branch check's Languages on main step (ci.yml; docs/testing.md, "A
# pushed branch"): the catalog check, the docs site's Keyboard page check and
# its languages check, which `pnpm check` runs at the branch's own version,
# run again on the branch merged onto main's current version, as the batch
# will read them. A language main gained after the branch left it then
# refuses the branch's missing words or out-of-step pages here rather than
# in its batch.
#
#   bash scripts/languages-on-main.sh <main>
#
# <main> is origin/main for a pushed branch, and HEAD^1 for a pull request's
# merge commit. It runs after the install: the Keyboard page check imports the
# app's own modules through Vite, so the merged checkout borrows the working
# copy's node_modules.
set -euo pipefail

main=${1:?usage: languages-on-main.sh <main>}

# Main is already in the branch, so `pnpm check` read the merged version.
if git merge-base --is-ancestor "$main" HEAD; then
  echo "This version holds $main, so pnpm check read its languages."
  exit 0
fi

source "$(dirname "${BASH_SOURCE[0]}")/merged-onto-main.sh"
merged_onto_main "$main" "Languages on main"
# A conflicting branch was read as it stands by pnpm check.
[[ -n $MERGED ]] || exit 0
ln -s "$PWD/node_modules" "$MERGED/node_modules"
echo "Reading the branch merged onto $main: a failure below is a word or page main's languages need."
# A subshell, so the removal on exit runs from the working copy, not the checkout it removes.
(
  cd "$MERGED"
  # The compiled catalog is built, never committed, and the Keyboard page reads it.
  node scripts/generate-messages.ts --compiled
  # Every check runs, so one run names every word and page to add.
  status=0
  node scripts/generate-messages.ts --check || status=1
  node scripts/docs-site-keyboard.ts --check || status=1
  node scripts/docs-site-languages.ts --check || status=1
  exit "$status"
)
