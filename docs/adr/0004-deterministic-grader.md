# 0004. Grade deterministically against hidden ground truth

- Status: accepted
- Date: 2026-11-27

## Context

Eval scores must move only when the agent changes. LLM judges are useful for open-ended quality
but add variance, cost and their own biases, and they can be talked into agreeing.

## Decision

Each scenario carries an `Expectation`: accepted categories, culprit strings, required mentions
(split into "evidence", facts in the data, and "inference", conclusions), red herrings and
required tools. Critical checks decide pass/fail; the rest feed a score. Integrity tests prove
every evidence string exists in the data and that a perfect report passes.

## Alternatives considered

- **LLM-as-judge for everything**: better for judging remediation quality, worse for
  reproducibility. Kept as a possible _additional_ score, never a replacement.

## Consequences

- Same report, same grade, every time, and grading is free.
- String matching can be too narrow (a correct answer in other words fails) or too loose. The
  `eval-skeptic` reviewer and the `debug-failed-eval` skill exist to catch both.
