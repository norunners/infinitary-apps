# Sourced by the branch check's steps that read a branch as its batch will:
# the branch merged onto main's current version (scripts/release-notes-change.sh,
# scripts/languages-on-main.sh; docs/testing.md, "A pushed branch").
#
#   merged_onto_main <main> <label>
#
# Writes the merge as objects only (git merge-tree), checks it out beside the
# working copy, so later steps still see the branch alone, and sets MERGED to
# that checkout's folder, removed when the calling shell exits. When the
# branch does not merge onto <main> without conflicts it leaves MERGED empty
# and prints a notice titled <label>: such a branch cannot join a batch as it
# is, so the caller reads it alone until it is brought up to date. Call it as
# a plain command, never in a condition, so `set -e` still stops on a failed
# step inside it.

merged_onto_main() {
  local main=$1 label=$2 tree merged
  MERGED=
  if ! tree=$(git merge-tree --write-tree --no-messages "$main" HEAD); then
    echo "::notice title=$label::This branch does not merge onto $main without conflicts, so it is read as it stands; bring it up to date to read it with main's."
    return 0
  fi
  # commit-tree needs a name; the commit is never pushed or kept.
  merged=$(GIT_AUTHOR_NAME=ci GIT_AUTHOR_EMAIL=ci@localhost GIT_COMMITTER_NAME=ci GIT_COMMITTER_EMAIL=ci@localhost \
    git commit-tree "$tree" -p "$(git rev-parse "$main")" -p HEAD -m "The branch merged onto $main")
  MERGED=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/merged-onto-main.XXXXXX")
  trap 'git worktree remove --force "$MERGED" >/dev/null 2>&1 || rm -rf "$MERGED"' EXIT
  git worktree add --quiet --detach "$MERGED" "$merged"
}
