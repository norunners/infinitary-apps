#!/bin/zsh
# Run one critic: run-one.sh <wording> <arm: astra|opus> <case: c1..c6>
# Reads a disposable case folder, writes the run's stream and timing to the evidence folder.
set -u
WORDING=$1 ARM=$2 CASE=$3
# PLAN_CRITIQUE_EVAL_DIR is the eval's working folder: briefs/ holds the critic words and schema, cases/ and cases2/
# the case folders build_cases2.py writes, and runs/ receives each run.
BASE="${PLAN_CRITIQUE_EVAL_DIR:?set PLAN_CRITIQUE_EVAL_DIR to the eval working folder}"
BRIEF="$BASE/briefs/critic-$WORDING.md"
SCHEMA="$BASE/briefs/verdict.schema.json"
DIR="$BASE/cases/$CASE"; [[ $WORDING == v3 ]] && DIR="$BASE/cases2/$CASE"
OUT="$BASE/runs/$WORDING-$ARM-$CASE"
cd "$DIR" || exit 2
start=$(date +%s)
if [[ $ARM == astra ]]; then
  codex exec -m gpt-6.2-astra -c model_reasoning_effort='"high"' -s read-only -C "$DIR" \
    --skip-git-repo-check --ignore-user-config --ignore-rules --ephemeral --color never \
    --json --output-schema "$SCHEMA" -o "$OUT.last.json" - < "$BRIEF" > "$OUT.stream.jsonl" 2> "$OUT.stderr.txt"
  code=$?
else
  claude -p --model claude-opus-5-5 --safe-mode --restricted --strict-mcp-config \
    --tools "Read,Grep,Glob" --output-format stream-json --verbose \
    < "$BRIEF" > "$OUT.stream.jsonl" 2> "$OUT.stderr.txt"
  code=$?
fi
end=$(date +%s)
printf '{"wording":"%s","arm":"%s","case":"%s","exit":%d,"seconds":%d}\n' "$WORDING" "$ARM" "$CASE" $code $((end-start)) > "$OUT.timing.json"
