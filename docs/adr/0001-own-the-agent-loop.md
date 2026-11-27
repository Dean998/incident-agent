# 0001. Own the agent loop on the Messages API

- Status: accepted
- Date: 2026-11-27

## Context

The agent must enforce per-turn guardrails (tool-call, cost and time budgets), call tools through
an MCP client, end on a structured terminal action, record a full trace for grading, and run
deterministically in CI against a scripted model, with no network and no cost.

## Decision

A hand-written tool-use loop over `client.beta.messages.stream(...).finalMessage()`, behind a
one-method `ModelClient` interface so tests can substitute a `FakeModel`.

## Alternatives considered

- **The SDK's tool runner** (`client.beta.messages.toolRunner`): less code, and the right default
  for most tool-using apps. It owns the loop, which makes budgets, MCP routing and the terminal
  `submit_report` action awkward to express.
- **Claude Managed Agents**: Anthropic hosts the loop and a sandbox, with persisted agent configs
  and sessions. The right choice for a production agent that doesn't need custom harness logic.
  Here the harness itself is the subject, the tools are a local MCP server, and the test suite
  must run offline.

## Consequences

- Full control and a fully offline test suite (47 tests, no API key).
- Loop edge cases are ours to handle and test: refusals, `max_tokens`, unparseable streamed input,
  missing reports, unknown tools, parallel calls.
- Revisit for a hosted deployment: Managed Agents with this MCP server attached would remove the
  loop code entirely.
