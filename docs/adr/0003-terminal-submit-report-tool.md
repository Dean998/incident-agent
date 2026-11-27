# 0003. End the investigation with a validated submit_report tool call

- Status: accepted
- Date: 2026-11-27

## Context

The output must be machine-gradeable (category, culprit, evidence) and the model decides when it
has enough evidence. On `claude-opus-5-5`, forced `tool_choice` (`any` / `tool`) is not
available.

## Decision

A `submit_report` tool whose JSON Schema is generated from a Zod schema. The loop validates the
input with the same schema; invalid reports go back as tool errors naming the fields to fix. If
the model ends its turn without reporting, it gets one nudge.

## Alternatives considered

- **Free-text answer, parsed afterwards**: brittle, and ungradeable without an LLM judge.
- **Structured outputs on a final turn**: needs the harness to decide when the final turn is,
  which is the model's call here.

## Consequences

- Reports are always schema-valid when accepted; the grader never parses prose.
- A model that never reports ends as `no_report`, and that counts as a failure.
