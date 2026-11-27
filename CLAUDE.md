@AGENTS.md

## Claude Code specifics

- Skills in `.claude/skills/`: `add-scenario`, `add-tool`, `run-evals`, `debug-failed-eval`.
- Hooks in `.claude/settings.json`: paid commands are blocked unless `ALLOW_PAID_RUNS=1`; every
  edited `.ts` file is linted and errors are fed back to you.
- Before finishing a change to `src/scenarios`, `evals/` or `src/agent/prompt.ts`, run the
  `eval-skeptic` subagent on the diff.
- `.mcp.json` registers this repo's observability server, so you can investigate a scenario
  yourself through the same tools the agent uses.
