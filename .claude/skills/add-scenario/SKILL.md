---
name: add-scenario
description: Add a recorded incident to the incident-agent eval suite (data, alert, hidden ground truth) so it is realistic, solvable and gradeable. Use when asked to add a scenario, test a new failure mode, or cover a case the agent gets wrong.
---

# Adding a scenario

A good scenario has one true root cause, evidence for it in at least two independent places, and
at least one plausible wrong answer.

1. **Write the incident story first**, in a comment at the top of
   `src/scenarios/<id>.ts`: what broke, how it propagated to the alert, and what a careless
   investigator would wrongly blame. If there's no tempting wrong answer, the scenario is too easy.

2. **Build the data** with `baseline(new ScenarioBuilder(nowIso, seed))`:
   - Pick a unique `seed` so the data is reproducible.
   - Override only the series that change. Use `ramp()` for gradual onsets and a step for deploys.
   - Put the onset **at least 10 minutes** before `now`, so `last10mAvg` differs from `baselineAvg`.
   - Corroborate in logs. The identifying value (account, tenant, endpoint, version) should
     _dominate_ a field (>80% of lines), with some noise from other values.
   - Add red herrings: an older deploy, a noisy-but-normal warning, an unrelated metric bump.
   - Never write the conclusion into the data ("root cause: …"). Real logs don't say that.

3. **The alert** fires on the _symptom_, which is often a different service from the cause.

4. **The expectation** (`expected`):
   - `categories`: usually one; two only if both are defensible (e.g. `bad_deploy` and
     `resource_exhaustion` for a deploy that exhausts a pool).
   - `culprit`: the strings a correct root cause names.
   - `mustMention`: `evidence` groups must be literally in the data; `inference` groups are
     conclusions (like "rollback"). Give several phrasings as alternatives.
   - `notTheCause`: the red herrings, checked only against the root cause.

5. **Register** it in `src/scenarios/index.ts`.

6. **Run `npm test`.** The integrity test proves the evidence exists; the oracle test proves a
   perfect report passes. Then run the `eval-skeptic` subagent.

7. **Optionally, with the user's approval of the cost**, run it live:
   `ALLOW_PAID_RUNS=1 npm run eval -- --scenario <id> --repeat 3 --budget-usd 3`. A scenario that
   passes 3/3 on the first try may be too easy; one that fails 3/3 may be unfair. Read the
   transcripts before deciding which.
