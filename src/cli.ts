import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { parseArgs } from 'node:util';
import { investigate, type Effort } from './agent/agent.js';
import { AnthropicModelClient, describeError } from './agent/model.js';
import { reportToMarkdown } from './agent/report.js';
import { createObservabilityServer } from './mcp/server.js';
import { ScenarioSource } from './observability/source.js';
import { getScenario, SCENARIOS } from './scenarios/index.js';
import { connectToScenario } from './session.js';

const USAGE = `Usage:
  incident-agent scenarios                         list recorded incidents
  incident-agent investigate --scenario <id> [--effort low|medium|high|xhigh|max] [--model <id>] [--json]
  incident-agent mcp --scenario <id>               serve the observability tools over stdio (for Claude Code etc.)`;

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    scenario: { type: 'string' },
    effort: { type: 'string', default: 'high' },
    model: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
});

function required(value: string | undefined, flag: string): string {
  if (!value) {
    console.error(`${flag} is required\n\n${USAGE}`);
    process.exit(1);
  }
  return value;
}

switch (command) {
  case 'scenarios':
    for (const s of SCENARIOS) {
      console.log(
        `${s.id.padEnd(32)} ${s.difficulty.padEnd(7)} ${s.alert.name} on ${s.alert.service}`,
      );
    }
    break;

  case 'mcp': {
    const scenario = getScenario(required(values.scenario, '--scenario'));
    // stdout carries the MCP protocol; anything human-readable goes to stderr.
    await createObservabilityServer(new ScenarioSource(scenario.data)).connect(
      new StdioServerTransport(),
    );
    console.error(`incident-observability MCP server: scenario ${scenario.id}`);
    break;
  }

  case 'investigate': {
    const scenario = getScenario(required(values.scenario, '--scenario'));
    const { client, close } = await connectToScenario(scenario);
    console.error(
      `▸ ${scenario.alert.name} on ${scenario.alert.service}: ${scenario.alert.summary}`,
    );
    try {
      const result = await investigate({
        alert: scenario.alert,
        mcp: client,
        model: new AnthropicModelClient(),
        ...(values.model && { modelId: values.model }),
        effort: values.effort as Effort,
        onEvent: (e) => {
          if (e.type === 'tool_call') console.error(`  → ${e.name} ${JSON.stringify(e.input)}`);
          if (e.type === 'report_rejected') console.error(`  ✗ report rejected: ${e.issues}`);
        },
      });
      const u = result.usage;
      console.error(
        `▸ ${result.stopReason} after ${result.turns} turns, ${result.toolCalls.length} tool calls, ` +
          `${(result.durationMs / 1000).toFixed(1)}s, $${u.costUsd.toFixed(3)} ` +
          `(in ${u.inputTokens}, cache read ${u.cacheReadTokens}, cache write ${u.cacheWriteTokens}, out ${u.outputTokens})\n`,
      );
      if (values.json) console.log(JSON.stringify(result.report, null, 2));
      else if (result.report) console.log(reportToMarkdown(result.report));
      else process.exitCode = 1;
    } catch (err) {
      console.error(`✗ ${describeError(err)}`);
      process.exitCode = 1;
    } finally {
      await close();
    }
    break;
  }

  default:
    console.error(USAGE);
    process.exitCode = command ? 1 : 0;
}
