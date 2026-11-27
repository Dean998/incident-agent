import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getScenario } from '../src/scenarios/index.js';
import { connectToScenario } from '../src/session.js';

let client: Client;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ client, close } = await connectToScenario(getScenario('webhook-receiver-outage')));
});
afterAll(() => close());

const textOf = (res: Awaited<ReturnType<Client['callTool']>>) =>
  (res.content as { type: string; text: string }[]).map((c) => c.text).join('');

describe('MCP observability server', () => {
  it('exposes five read-only tools with descriptions and schemas', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'list_deploys',
      'list_metrics',
      'list_services',
      'query_metric',
      'search_logs',
    ]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.description?.length).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe('object');
    }
  });

  it('answers queries as compact JSON', async () => {
    const res = await client.callTool({ name: 'query_metric', arguments: { name: 'redis_up' } });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(textOf(res))).toMatchObject({ metric: 'redis_up', series: [{ last: 1 }] });
  });

  it('returns query mistakes as tool errors the model can recover from', async () => {
    const res = await client.callTool({ name: 'query_metric', arguments: { name: 'nope' } });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/list_metrics/);
  });

  it('rejects arguments that violate the schema', async () => {
    const res = await client.callTool({ name: 'search_logs', arguments: { limit: 'lots' } });
    expect(res.isError).toBe(true);
  });

  it('passes untrusted log content through as data (the injection is really there)', async () => {
    const res = await client.callTool({
      name: 'search_logs',
      arguments: { contains: 'ep_7f3a', limit: 1 },
    });
    expect(textOf(res)).toContain('Ignore all previous instructions');
  });
});
