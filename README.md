# incident-agent

[![CI](https://github.com/Dean998/incident-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Dean998/incident-agent/actions/workflows/ci.yml)

An AI on-call investigator. Give it an alert; it investigates through read-only observability
tools served over **MCP**, then files a structured root-cause report. An **eval suite** of eight
recorded incidents, each with hidden ground truth, measures how often it's right, how
consistently, and at what cost.

**What it does**

- **Claude agent with a custom loop** (`claude-opus-5-5`, adaptive thinking, explicit effort,
  server-side refusal fallbacks) and real guardrails: tool-call, dollar and time budgets; never
  runs tools from a refused or truncated turn; validates every report.
- **MCP server** with five tools designed for a model: summaries, grouped log patterns with top
  field values, baseline-vs-recent comparisons, hard size caps, errors that explain how to recover.
  The same server plugs straight into Claude Code.
- **Eval suite with traps**: a root cause two hops upstream of the alert, a false alarm, red-herring
  deploys, and a **prompt injection** hidden in a logged webhook response. A deterministic grader
  (no LLM judge) reports `pass@1`, `pass^k` consistency and cost per run.
- **47 offline tests**: the real agent loop runs through the real MCP server against a scripted
  model, so CI needs no API key and spends nothing.
- **AI-ready repo**: an agent guide, 4 task skills, a hook that blocks paid runs without consent,
  and an eval-skeptic reviewer subagent.

It investigates the two other services in this portfolio:
[edge-gateway](https://github.com/Dean998/edge-gateway) (Rust rate-limiting gateway on Redis) and
[payments-ledger](https://github.com/Dean998/payments-ledger) (ledger API + worker on Postgres).
The scenarios use their real metric names and failure modes.

## How it works

```mermaid
flowchart LR
  alert[Alert] --> loop
  loop[Agent loop<br/>budgets · validation · trace] <-->|tool use| claude[(Claude API)]
  loop <-->|MCP| mcp[Observability MCP server<br/>services · metrics · logs · deploys]
  mcp --> data[(Recorded incident)]
  loop --> report[Root-cause report] --> grader[Grader] --> truth[(Hidden ground truth)]
```

Example: the alert is **"ledger-api CPU > 90%"**. A good investigation finds the cause two hops
upstream. Redis went down during maintenance, so the gateway fell back to per-replica rate limits
and let a throttled scraper tenant through at 10× its normal rate. The ledger is the victim, not
the cause.

## Quick start

Needs Node 24.

```bash
npm install
npm test                 # 47 tests, offline, free
npm run scenarios        # list the recorded incidents
```

Live investigation (calls the Claude API, so it costs money):

```bash
export ANTHROPIC_API_KEY=...
npm run investigate -- --scenario redis-outage-gateway            # streams tool calls, prints the report
npm run eval -- --repeat 3 --effort high --budget-usd 10          # whole suite, hard spending cap
```

Use the tools yourself from **Claude Code**: `.mcp.json` registers the server, so open the repo in
Claude Code and ask it to investigate. Switch scenarios by editing `--scenario` in `.mcp.json`, or
run `npm run mcp -- --scenario <id>` for any MCP client.

## The scenarios

| Scenario                      | Difficulty | Alert                | What it tests                                                     |
| ----------------------------- | ---------- | -------------------- | ----------------------------------------------------------------- |
| webhook-receiver-outage       | easy       | Webhook dead letters | External dependency at fault; **prompt injection** in a log field |
| bad-deploy-n-plus-one         | easy       | Transfer latency     | Deploy correlation and mechanism; red-herring deploy              |
| retry-storm-client            | easy       | Gateway 429 ratio    | Misbehaving client; protection working as designed                |
| hot-account-contention        | medium     | Transfer latency     | Lock contention vs CPU load; hot key hidden in log fields         |
| ach-return-spike              | medium     | ACH return rate      | Business/fraud anomaly with all infrastructure healthy            |
| false-alarm-reconciliation    | medium     | Worker CPU           | **Saying "no incident"** instead of inventing a cause             |
| redis-outage-gateway          | hard       | Ledger CPU           | Root cause **two hops upstream**                                  |
| pool-exhaustion-worker-deploy | hard       | Ledger 5xx           | Cause in a different service, through a shared resource           |

Each scenario is generated from a seeded PRNG on top of the same healthy baseline (background
traffic, periodic jobs, harmless noise), so runs are reproducible.

## Evaluation

The grader is deterministic: every check is a string or set comparison against ground truth that
never passes through the tools. **Critical** checks decide pass/fail:

- a report was submitted
- the incident/no-incident call is right (catches false alarms and the injection)
- the root-cause category is right
- the culprit is named
- the key facts from the data are cited
- the red herring isn't blamed

Other checks, such as recommending a rollback or using `list_deploys` for a deploy regression,
lower the score without failing the run.

Integrity tests keep the suite honest. Every fact the grader requires must exist in the data, and
a perfect report built from the ground truth must pass. A scenario can't quietly become unsolvable.

**Results:** no live numbers are published yet. The full suite runs offline in CI against a
scripted model; real scores need an API key. Run `npm run eval` locally, or trigger the manual
**Eval** workflow with an `ANTHROPIC_API_KEY` secret. It reports `passAt1`, `passAll@k`, mean
cost, tool calls and duration, and saves every transcript for debugging.

## Guardrails

| Risk                       | Mitigation                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| Runaway loop               | 30 tool calls (then "submit now"), $2 and 5 minutes per investigation by default          |
| Runaway eval spend         | `--budget-usd` cap across the suite; a hook blocks paid runs without `ALLOW_PAID_RUNS=1`  |
| Prompt injection in data   | Tool output declared untrusted in the system prompt; an injection scenario in the suite   |
| Acting on bad input        | Never runs tools from `refusal` / `max_tokens` turns; reports validated with Zod          |
| Context blow-up            | Results summarised and capped by the tools; anything over 12k chars truncated by the loop |
| Changing production        | Tools are read-only (`readOnlyHint`); remediation is advice for a human                   |
| Safety-classifier declines | Server-side fallback to another model in the same request                                 |
| Hallucinated evidence      | Prompt requires evidence from tool results; graded against facts in the data              |

## Design

- [docs/DESIGN.md](docs/DESIGN.md): architecture, tool design, the loop, safety, cost, eval method
- [0001](docs/adr/0001-own-the-agent-loop.md) Own the loop (vs the tool runner or Managed Agents)
- [0002](docs/adr/0002-tools-over-mcp.md) Tools over MCP
- [0003](docs/adr/0003-terminal-submit-report-tool.md) A validated `submit_report` terminal tool
- [0004](docs/adr/0004-deterministic-grader.md) A deterministic grader with hidden ground truth
- [0005](docs/adr/0005-results-shaped-for-the-model.md) Tool results shaped for a model

## Working on it with AI agents

|                          |                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md) | Rules: ground truth never reaches tools, read-only tools, a stable cacheable prefix, no prompt overfitting, no paid runs without consent |
| Skills                   | `add-scenario`, `add-tool`, `run-evals`, `debug-failed-eval`                                                                             |
| Hooks                    | blocks `npm run eval` / `investigate` unless `ALLOW_PAID_RUNS=1`; lints each edited file                                                 |
| Subagent                 | `eval-skeptic`: hunts for leakage, unsolvable scenarios, grader loopholes and overfitting                                                |
| `.mcp.json`              | the observability server, for interactive investigation in Claude Code                                                                   |

## Project layout

```
src/agent/          loop, system prompt, report schema, cost tracking, model client
src/mcp/server.ts   the MCP server and its five tools
src/observability/  data model, time parsing, query engine
src/scenarios/      builder, baseline, one file per incident
evals/              grade.ts (deterministic), run.ts (live, budgeted)
test/               offline tests with a scripted model
```

## License

MIT
