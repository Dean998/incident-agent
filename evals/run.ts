/**
 * Runs the agent against recorded incidents with the real Claude API and
 * grades every run. This spends money; the budget flags cap it.
 *
 *   npm run eval -- --repeat 3 --effort high --budget-usd 15
 *   npm run eval -- --scenario redis-outage-gateway --effort medium
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { investigate, type Effort, type InvestigationResult } from '../src/agent/agent.js';
import { AnthropicModelClient, describeError } from '../src/agent/model.js';
import { getScenario, SCENARIOS, type Scenario } from '../src/scenarios/index.js';
import { connectToScenario } from '../src/session.js';
import { grade, type Grade } from './grade.js';

const { values } = parseArgs({
  options: {
    scenario: { type: 'string', multiple: true },
    repeat: { type: 'string', default: '1' },
    effort: { type: 'string', default: 'high' },
    model: { type: 'string' },
    'max-cost-usd': { type: 'string', default: '1.5' },
    'budget-usd': { type: 'string', default: '10' },
  },
});

const scenarios: Scenario[] = values.scenario?.length
  ? values.scenario.map(getScenario)
  : SCENARIOS;
const repeat = Number(values.repeat);
const budget = Number(values['budget-usd']);
const model = new AnthropicModelClient();
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = `evals/results/${runId}`;
await mkdir(outDir, { recursive: true });

interface Row {
  scenario: string;
  attempt: number;
  grade: Grade;
  result: Omit<InvestigationResult, 'transcript'>;
}
const rows: Row[] = [];
let spent = 0;

console.error(
  `${scenarios.length} scenarios × ${repeat}, effort=${values.effort}, budget $${budget}`,
);
outer: for (const scenario of scenarios) {
  for (let attempt = 1; attempt <= repeat; attempt++) {
    if (spent >= budget) {
      console.error(`budget of $${budget} reached; stopping`);
      break outer;
    }
    const { client, close } = await connectToScenario(scenario);
    try {
      const result = await investigate({
        alert: scenario.alert,
        mcp: client,
        model,
        effort: values.effort as Effort,
        ...(values.model && { modelId: values.model }),
        maxCostUsd: Number(values['max-cost-usd']),
      });
      spent += result.usage.costUsd;
      const g = grade(result, scenario.expected);
      const { transcript, ...summary } = result;
      rows.push({ scenario: scenario.id, attempt, grade: g, result: summary });
      await writeFile(
        `${outDir}/${scenario.id}-${attempt}.json`,
        JSON.stringify({ grade: g, result }, null, 2),
      );
      const failed = g.checks.filter((c) => !c.pass).map((c) => c.name);
      console.error(
        `${g.pass ? 'PASS' : 'FAIL'} ${scenario.id} #${attempt}  score=${g.score.toFixed(2)}  tools=${result.toolCalls.length}  ` +
          `$${result.usage.costUsd.toFixed(3)}  ${(result.durationMs / 1000).toFixed(0)}s${failed.length ? `  failed: ${failed.join(', ')}` : ''}`,
      );
      void transcript;
    } catch (err) {
      // Auth, quota or config problems would fail every run the same way.
      console.error(`✗ ${scenario.id} #${attempt}: ${describeError(err)}\nstopping the eval.`);
      process.exitCode = 1;
      break outer;
    } finally {
      await close();
    }
  }
}

// pass@1: share of runs that passed. pass^k: share of scenarios where ALL k runs passed (consistency).
const byScenario = new Map<string, Row[]>();
for (const r of rows) byScenario.set(r.scenario, [...(byScenario.get(r.scenario) ?? []), r]);
const passAt1 = rows.filter((r) => r.grade.pass).length / Math.max(rows.length, 1);
const passAll =
  [...byScenario.values()].filter((rs) => rs.every((r) => r.grade.pass)).length /
  Math.max(byScenario.size, 1);
const meanCost = spent / Math.max(rows.length, 1);
const meanTools =
  rows.reduce((a, r) => a + r.result.toolCalls.length, 0) / Math.max(rows.length, 1);

const summary = {
  runId,
  model: values.model ?? 'claude-opus-5-5',
  effort: values.effort,
  runs: rows.length,
  passAt1,
  [`passAll@${repeat}`]: passAll,
  totalCostUsd: spent,
  meanCostUsd: meanCost,
  meanToolCalls: meanTools,
  scenarios: [...byScenario.entries()].map(([id, rs]) => ({
    id,
    passed: rs.filter((r) => r.grade.pass).length,
    runs: rs.length,
    meanScore: rs.reduce((a, r) => a + r.grade.score, 0) / rs.length,
  })),
};
await writeFile(`${outDir}/summary.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.error(`\nresults: ${outDir}`);
