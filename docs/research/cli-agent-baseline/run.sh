#!/usr/bin/env bash
# Runs each task in tasks/ with a real Claude Code agent against one elise binary.
# Usage: run.sh <path-to-elise-binary> <label>   Output: results/<label>/<task>.json + summary.tsv
# Read-only: the agent may only run `elise`; the prompt forbids changes.
set -euo pipefail
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1"); LABEL=$2
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$HERE/results/$LABEL; mkdir -p "$OUT"
BINDIR=$(mktemp -d); ln -s "$BIN" "$BINDIR/elise"
WORK=$(mktemp -d); cd "$WORK"
echo "elise version: $("$BINDIR/elise" --version)" > "$OUT/version.txt"
printf 'task\tturns\ttokens_total\tinput\tcache_create\tcache_read\toutput\tcost_usd\n' > "$OUT/summary.tsv"
for f in "$HERE"/tasks/*.txt; do
  name=$(basename "$f" .txt)
  prompt="You have the \`elise\` command line tool on PATH (Elise, a security scanner). Answer with it only. Read only: do not triage, comment, scan, stop, resume, add, remove or change anything. Question: $(cat "$f")"
  PATH="$BINDIR:$PATH" claude -p "$prompt" --output-format json --model sonnet \
    --tools Bash --allowedTools 'Bash(elise:*)' --setting-sources '' --disable-slash-commands \
    --no-session-persistence --max-turns 20 --max-budget-usd 2 > "$OUT/$name.json" || true
  jq -r --arg n "$name" '[$n,.num_turns,(.usage.input_tokens+.usage.cache_creation_input_tokens+.usage.cache_read_input_tokens+.usage.output_tokens),.usage.input_tokens,.usage.cache_creation_input_tokens,.usage.cache_read_input_tokens,.usage.output_tokens,.total_cost_usd]|@tsv' "$OUT/$name.json" >> "$OUT/summary.tsv"
done
cat "$OUT/summary.tsv"
