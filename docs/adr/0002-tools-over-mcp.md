# 0002. Expose observability tools through MCP

- Status: accepted
- Date: 2026-11-27

## Context

The investigation tools should be usable by this agent, by Claude Code during development, and
eventually by other agents, and the data source behind them should be swappable (recorded
scenarios today, Prometheus/Loki later).

## Decision

An MCP server (`@modelcontextprotocol/sdk`) built over an `ObservabilitySource` interface. The
agent connects with an in-process MCP client (`InMemoryTransport`); `npm run mcp` serves the same
tools over stdio.

## Alternatives considered

- **Plain functions passed to the agent**: simpler, but only this agent could use them, and the
  schema, validation and error contract would be ad hoc.

## Consequences

- One tool contract for every client, with argument validation done by the server.
- Claude Code can investigate the same scenarios interactively (`.mcp.json`), which is useful for
  building intuition about what a good investigation looks like.
- A small per-call overhead (JSON-RPC in process), negligible next to model latency.
