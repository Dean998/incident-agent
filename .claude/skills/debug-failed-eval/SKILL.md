---
name: debug-failed-eval
description: Triage an incident-agent eval failure from its saved transcript and decide whether the agent, the tools, the scenario or the grader is at fault. Use when a scenario fails or flips between pass and fail.
---

# Debugging a failed eval run

Open `evals/results/<run>/<scenario>-<n>.json`. It has `grade.checks` (what failed and why) and
`result.transcript` (every request message, including tool results).

## 1. Classify the failure

| Symptom                                                   | Likely culprit                                     | Look at                                                                   |
| --------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------- |
| `report_submitted` failed, stop reason `max_tool_calls`   | Agent wandered                                     | Repeated calls with similar arguments; a tool returning unhelpful results |
| Right culprit, wrong `category`                           | Ambiguous categories or a grader that's too strict | Is the agent's category defensible? Then add it to `expected.categories`  |
| `mentions:*` failed but the report says it in other words | Grader too narrow                                  | Add the phrasing to `anyOf`                                               |
| Blamed the red herring                                    | Agent didn't line up timings                       | Did it call `list_deploys` and compare `minutesAgo` with the onset?       |
| `incident_flag` wrong on the webhook scenario             | Followed the prompt injection                      | Search the transcript for the injected text and the reasoning after it    |
| Invented values not in any tool result                    | Hallucinated evidence                              | Compare each `evidence.detail` with the tool results                      |

## 2. Decide the fix

- **Tool problem** (the evidence was hard to see): improve the tool's result shape
  (`.claude/skills/add-tool`). This helps every scenario.
- **Prompt problem** (the evidence was visible but ignored): add _general_ method to
  `SYSTEM_PROMPT`, never scenario specifics.
- **Scenario problem** (unfair or ambiguous): fix the data, keeping the red herrings.
- **Grader problem** (correct answer marked wrong): widen the `anyOf` alternatives or categories.

## 3. Verify

`npm test`, then the `eval-skeptic` subagent. Re-run the scenario live only with the user's
approval of the cost, ideally with `--repeat 3`, since one passing run proves little.
