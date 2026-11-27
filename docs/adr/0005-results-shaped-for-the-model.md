# 0005. Shape tool results for a model, not a dashboard

- Status: accepted
- Date: 2026-11-27

## Context

Raw observability data is huge: one scenario has thousands of log lines and 180 points per series.
Dumping it wastes context and money, and buries the signal among noise the model must then sift.

## Decision

Tools summarise. Metrics return baseline-vs-recent averages and at most 24 downsampled points.
Logs return pattern groups with counts and top field values, plus at most 50 raw lines. Every
result is capped, and errors include recovery hints.

## Alternatives considered

- **Raw data with pagination**: maximally flexible, but the model spends most of its turns paging.
- **Pre-computed anomaly verdicts ("this is the root cause")**: would make the eval meaningless.
  The tools surface comparisons; the model still has to reason about causality and timing.

## Consequences

- Small, information-dense turns. The target is 5–15 tool calls per investigation; live eval
  runs report the actual number (`meanToolCalls`).
- The summary format is part of the agent's interface: changing it can change behaviour, so tool
  changes need an eval run before and after.
