import Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { investigate } from '../src/agent/agent.js';
import { SYSTEM_PROMPT } from '../src/agent/prompt.js';
import { getScenario, SCENARIOS } from '../src/scenarios/index.js';
import { connectToScenario } from '../src/session.js';
import { grade } from '../evals/grade.js';
import { FakeModel, lastToolResults, message, oracleReport, text, toolUse } from './helpers.js';

const scenario = getScenario('webhook-receiver-outage');
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

async function run(
  model: FakeModel,
  opts: { maxToolCalls?: number; maxCostUsd?: number; s?: typeof scenario } = {},
) {
  const s = opts.s ?? scenario;
  const { client, close } = await connectToScenario(s);
  closers.push(close);
  return investigate({ alert: s.alert, mcp: client, model, ...opts });
}

describe('investigate', () => {
  it('routes tool calls through MCP, feeds results back, and ends on an accepted report', async () => {
    const model = new FakeModel([
      () =>
        message([
          text('Checking logs.'),
          toolUse('search_logs', { service: 'ledger-worker', level: 'warn' }),
        ]),
      (req) => {
        expect(lastToolResults(req).join()).toContain('ep_7f3a');
        return message([toolUse('submit_report', oracleReport(scenario))]);
      },
    ]);
    const result = await run(model);
    expect(result.stopReason).toBe('reported');
    expect(result.report?.rootCause.category).toBe('dependency_outage');
    expect(result.toolCalls).toEqual([
      expect.objectContaining({ name: 'search_logs', isError: false, turn: 1 }),
    ]);
    expect(result.turns).toBe(2);
  });

  it('sends a stable, cacheable request with effort, fallbacks and tools in a fixed order', async () => {
    const model = new FakeModel([
      () => message([toolUse('list_services', {})]),
      () => message([toolUse('submit_report', oracleReport(scenario))]),
    ]);
    await run(model);
    const [first, second] = model.requests;
    expect(first).toMatchObject({
      model: 'claude-opus-5-5',
      system: SYSTEM_PROMPT,
      output_config: { effort: 'high' },
      cache_control: { type: 'ephemeral' },
      fallbacks: 'default',
      betas: ['server-side-fallback-2026-07-01'],
    });
    const names = first!.tools!.map((t) => ('name' in t ? t.name : ''));
    expect(names).toEqual([
      'list_deploys',
      'list_metrics',
      'list_services',
      'query_metric',
      'search_logs',
      'submit_report',
    ]);
    // Same prefix on every turn, so the cache hits.
    expect(JSON.stringify(second!.tools)).toBe(JSON.stringify(first!.tools));
    expect(second!.messages.slice(0, first!.messages.length)).toEqual(first!.messages);
  });

  it('returns all parallel tool results in one message, in call order', async () => {
    const model = new FakeModel([
      () =>
        message([
          toolUse('list_services', {}),
          toolUse('list_deploys', {}),
          toolUse('query_metric', { name: 'redis_up' }),
        ]),
      (req) => {
        const results = lastToolResults(req);
        expect(results).toHaveLength(3);
        expect(results[0]).toContain('edge-gateway');
        expect(results[1]).toContain('v1.13.2');
        expect(results[2]).toContain('redis_up');
        return message([toolUse('submit_report', oracleReport(scenario))]);
      },
    ]);
    expect((await run(model)).toolCalls).toHaveLength(3);
  });

  it('rejects an invalid report with the reasons, then accepts the fix', async () => {
    const bad = {
      ...oracleReport(scenario),
      rootCause: { category: 'gremlins', service: '', description: 'x' },
    };
    const model = new FakeModel([
      () => message([toolUse('submit_report', bad)]),
      (req) => {
        expect(lastToolResults(req)[0]).toMatch(/rejected: .*category/);
        return message([toolUse('submit_report', oracleReport(scenario))]);
      },
    ]);
    expect((await run(model)).stopReason).toBe('reported');
  });

  it('nudges once if the model stops without reporting, then gives up', async () => {
    const model = new FakeModel([() => message([text('I think it is fine.')], 'end_turn')]);
    const result = await run(model);
    expect(result.stopReason).toBe('no_report');
    expect(model.requests).toHaveLength(2);
    expect(JSON.stringify(model.requests[1]!.messages.at(-1))).toContain('submit_report');
  });

  it('enforces the tool-call budget', async () => {
    const model = new FakeModel([() => message([toolUse('list_services', {})])]);
    const result = await run(model, { maxToolCalls: 3 });
    expect(result.stopReason).toBe('max_tool_calls');
    expect(result.toolCalls).toHaveLength(3);
    expect(JSON.stringify(model.requests.at(-1)!.messages.at(-1))).toContain('budget');
  });

  it('stops when the cost budget is exceeded', async () => {
    const expensive = { input_tokens: 400_000, output_tokens: 10_000 }; // ≈ $1.80 per turn on Opus 5.5
    const model = new FakeModel([
      () => message([toolUse('list_services', {})], 'tool_use', expensive),
    ]);
    const result = await run(model, { maxCostUsd: 2 });
    expect(result.stopReason).toBe('budget_exceeded');
    expect(result.usage.costUsd).toBeCloseTo(3.6, 1);
  });

  it('never runs tools from a refused or truncated turn', async () => {
    for (const stop of ['refusal', 'max_tokens'] as const) {
      const model = new FakeModel([() => message([toolUse('list_services', {})], stop)]);
      const result = await run(model);
      expect(result.stopReason).toBe(stop);
      expect(result.toolCalls).toHaveLength(0);
    }
  });

  it('reports unknown tools back to the model as errors', async () => {
    const model = new FakeModel([
      () => message([toolUse('delete_database', {})]),
      (req) => {
        expect(lastToolResults(req)[0]).toMatch(/Unknown tool/);
        return message([toolUse('submit_report', oracleReport(scenario))]);
      },
    ]);
    expect((await run(model)).stopReason).toBe('reported');
  });
});

describe('error handling', () => {
  it('retries a turn whose streamed tool input could not be parsed', async () => {
    let calls = 0;
    const model = new FakeModel([
      () => {
        calls++;
        throw new Anthropic.AnthropicError(
          'Unable to parse tool parameter JSON from model. Error: x. JSON: {"na',
        );
      },
      () => message([toolUse('submit_report', oracleReport(scenario))]),
    ]);
    const result = await run(model);
    expect(calls).toBe(1);
    expect(result.stopReason).toBe('reported');
  });

  it('fails fast on configuration errors such as missing credentials', async () => {
    const model = new FakeModel([
      () => {
        throw new Anthropic.AnthropicError('Could not resolve authentication method.');
      },
    ]);
    await expect(run(model)).rejects.toThrow(/authentication/);
    expect(model.requests).toHaveLength(1);
  });
});

describe('end to end with an oracle model', () => {
  it.each(SCENARIOS.map((s) => [s.id, s] as const))(
    '%s: a ground-truth report passes the grader',
    async (_id, s) => {
      const model = new FakeModel([
        () =>
          message([
            toolUse('list_services', {}),
            toolUse('list_deploys', {}),
            toolUse('search_logs', { level: 'warn' }),
          ]),
        () => message([toolUse('query_metric', { name: 'pg_connections' })]),
        () => message([toolUse('submit_report', oracleReport(s))]),
      ]);
      const result = await run(model, { s });
      const g = grade(result, s.expected);
      expect(g.checks.filter((c) => !c.pass)).toEqual([]);
      expect(g.pass).toBe(true);
    },
  );
});
