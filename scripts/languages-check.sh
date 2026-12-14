#!/usr/bin/env bash
# The catalog check, the docs site's Keyboard page check and its languages
# check, which `pnpm check` also runs, on the checkout in the current folder,
# for the steps that need them before the rest of `pnpm check`:
# scripts/languages-on-main.sh, on a branch merged onto main, and the merge
# batch's first job (batch-checks.yml), so a batch whose changes together
# leave a word or page missing in a language fails within minutes, before
# its lanes start (docs/testing.md, "The swept batch").
#
#   bash scripts/languages-check.sh
#
# It runs after the install: the Keyboard page check imports the app's own
# modules through Vite.
set -uo pipefail

# The compiled catalog is built, never committed, and the Keyboard page reads it.
node scripts/generate-messages.ts --compiled || exit 1
# Every check runs, so one run names every word and page to add.
status=0
node scripts/generate-messages.ts --check || status=1
node scripts/docs-site-keyboard.ts --check || status=1
node scripts/docs-site-languages.ts --check || status=1
exit "$status"
