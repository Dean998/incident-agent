---
name: run-evals
description: Run the incident-agent eval suite against the real Claude API, within an approved budget, and report pass rates, consistency and cost honestly. Use when asked how well the agent works, to compare prompt/effort/model changes, or to produce eval numbers.
---

# Running evals

Evals cost money. Every run needs the user's explicit approval of what will run and the budget.

1. **Agree the plan with the user**: which scenarios, how many repeats, which effort/model, and a
   hard budget. Suggest starting small: all 8 scenarios × 1 at `--effort high` with
   `--budget-usd 5`. Look at real costs from that before proposing more repeats.

2. **Run** (the hook needs the opt-in):

   ```bash
   ALLOW_PAID_RUNS=1 npm run eval -- --repeat 1 --effort high --budget-usd 5
   ```

   Each run writes `evals/results/<timestamp>/` with one JSON per attempt (grade + full
   transcript) and `summary.json`.

3. **Report**:
   - `passAt1` (share of runs that passed) and, with repeats, `passAll@k` (scenarios where every
     run passed: the consistency number that matters for on-call).
   - Mean cost and tool calls per run, total spend.
   - Per-scenario failures with the failed check names.
   - Never round up, and never quote numbers from a run that hit its budget part-way as if it
     covered the whole suite.

4. **Comparing two configurations** (effort, prompt, model): same scenarios, same repeats, run
   back to back. With 8 scenarios, one scenario is 12.5 points: don't call a one-scenario
   difference an improvement without repeats.

5. Results are gitignored. If the user wants numbers in the README, add them with the date,
   commit, model, effort and repeats, plus a link to how to reproduce.
