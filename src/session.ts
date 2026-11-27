import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createObservabilityServer } from './mcp/server.js';
import { ScenarioSource } from './observability/source.js';
import type { Scenario } from './scenarios/index.js';

/**
 * Connects an MCP client to a scenario's observability server in-process.
 * Only `scenario.data` crosses into the server; `scenario.expected` (the
 * ground truth) never does.
 */
export async function connectToScenario(
  scenario: Scenario,
): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = createObservabilityServer(new ScenarioSource(scenario.data));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'incident-agent', version: '0.1.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
