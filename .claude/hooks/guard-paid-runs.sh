#!/usr/bin/env bash
# PreToolUse hook (Bash): live investigations and evals call the Claude API
# and cost money. Block them unless the user opted in for this session with
# ALLOW_PAID_RUNS=1. Exit code 2 blocks the call and shows stderr to the agent.
set -euo pipefail
cmd=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tool_input?.command??""))')
if [[ "$cmd" =~ (npm[[:space:]]+run[[:space:]]+(-s[[:space:]]+)?(eval|investigate)|tsx[[:space:]]+evals/run\.ts|src/cli\.ts[[:space:]]+investigate) ]]; then
  if [[ "${ALLOW_PAID_RUNS:-}" != "1" ]]; then
    echo "Blocked: this runs the agent against the paid Claude API. Ask the user to approve the run and its budget (e.g. --budget-usd 5), then they can set ALLOW_PAID_RUNS=1." >&2
    exit 2
  fi
fi
exit 0
