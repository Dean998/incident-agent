import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlockParam,
  BetaMessageParam,
  BetaTool,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { z } from 'zod';
import type { Alert } from '../observability/types.js';
import { addUsage, emptyUsage, type UsageTotals } from './cost.js';
import type { ModelClient } from './model.js';
import { alertMessage, SYSTEM_PROMPT } from './prompt.js';
import { Report } from './report.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface InvestigateOptions {
  alert: Alert;
  /** Connected MCP client whose tools the agent may use. */
  mcp: Client;
  model: ModelClient;
  modelId?: string;
  effort?: Effort;
  /** Guardrails. */
  maxToolCalls?: number;
  maxCostUsd?: number;
  timeoutMs?: number;
  onEvent?: (event: AgentEvent) => void;
}

export type AgentEvent =
  | { type: 'turn'; turn: number; costUsd: number }
  | { type: 'tool_call'; name: string; input: unknown }
  | { type: 'tool_result'; name: string; isError: boolean; chars: number; ms: number }
  | { type: 'report_rejected'; issues: string };

export type StopReason =
  | 'reported'
  | 'no_report'
  | 'max_tool_calls'
  | 'budget_exceeded'
  | 'timeout'
  | 'refusal'
  | 'max_tokens';

export interface ToolCallTrace {
  turn: number;
  name: string;
  input: unknown;
  isError: boolean;
  outputChars: number;
  ms: number;
}

export interface InvestigationResult {
  report: Report | null;
  stopReason: StopReason;
  turns: number;
  toolCalls: ToolCallTrace[];
  usage: UsageTotals;
  durationMs: number;
  transcript: BetaMessageParam[];
}

const SUBMIT_REPORT = 'submit_report';
/** Tool output beyond this is cut, so one huge result can't flood the context window. */
const MAX_TOOL_OUTPUT_CHARS = 12_000;

/**
 * The SDK reports an unparseable streamed tool input as a plain
 * AnthropicError (no subclass), the same class it uses for configuration
 * errors such as missing credentials, so the message is the only way to tell
 * them apart. Errors that aren't AnthropicErrors at all (e.g. a socket closed
 * mid-stream) are transient too.
 */
function isTransientStreamError(err: unknown): boolean {
  if (err instanceof Anthropic.APIError) return false;
  if (err instanceof Anthropic.AnthropicError)
    return err.message.startsWith('Unable to parse tool parameter JSON');
  return true;
}

/** Zod → JSON Schema for a tool definition, minus the `$schema` marker. */
function jsonSchema(schema: z.ZodType): BetaTool['input_schema'] {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest as BetaTool['input_schema'];
}

const submitReportTool: BetaTool = {
  name: SUBMIT_REPORT,
  description:
    'Submit your final root-cause report. Call this exactly once, when you have enough evidence. The investigation ends when the report is accepted.',
  input_schema: jsonSchema(Report),
  eager_input_streaming: true,
};

/**
 * One investigation: a manual tool-use loop over the MCP server's tools plus
 * a terminal submit_report tool.
 *
 * The loop is hand-written rather than the SDK's beta tool runner because it
 * needs per-turn guardrails (tool-call, cost and time budgets), tool calls
 * routed through MCP, a structured terminal action, and a full trace for the
 * eval grader.
 */
export async function investigate(opts: InvestigateOptions): Promise<InvestigationResult> {
  const started = Date.now();
  const maxToolCalls = opts.maxToolCalls ?? 30;
  const maxCostUsd = opts.maxCostUsd ?? 2;
  const timeoutMs = opts.timeoutMs ?? 5 * 60_000;
  const emit = opts.onEvent ?? (() => {});

  // Tools come from the MCP server. Sorted, so the tools prefix is identical
  // on every request and stays cached.
  const { tools: mcpTools } = await opts.mcp.listTools();
  const tools: BetaTool[] = [
    ...mcpTools
      .map((t): BetaTool => ({
        name: t.name,
        description: t.description ?? '',
        input_schema: t.inputSchema,
        eager_input_streaming: true,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    submitReportTool,
  ];
  const known = new Set(tools.map((t) => t.name));

  const messages: BetaMessageParam[] = [{ role: 'user', content: alertMessage(opts.alert) }];
  const toolCalls: ToolCallTrace[] = [];
  let usage = emptyUsage();
  let nudged = false;
  // Turns since the tool-call budget ran out; the model gets two to submit.
  let turnsOverBudget = 0;
  let unparseableRetries = 0;

  const done = (stopReason: StopReason, report: Report | null = null): InvestigationResult => ({
    report,
    stopReason,
    turns: messages.filter((m) => m.role === 'assistant').length,
    toolCalls,
    usage,
    durationMs: Date.now() - started,
    transcript: messages,
  });

  for (let turn = 1; ; turn++) {
    if (Date.now() - started > timeoutMs) return done('timeout');
    if (usage.costUsd > maxCostUsd) return done('budget_exceeded');

    let response;
    try {
      response = await opts.model.createMessage({
        model: opts.modelId ?? DEFAULT_MODEL,
        max_tokens: 32_000,
        system: SYSTEM_PROMPT,
        tools,
        messages,
        output_config: { effort: opts.effort ?? 'high' },
        // Cache the growing conversation prefix: each turn re-reads it at ~5% of the input price.
        cache_control: { type: 'ephemeral' },
        // If the model declines on a safety classifier, retry the same request on a fallback model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      unparseableRetries = 0;
    } catch (err) {
      // Retry only what a retry can fix: a tool input that streamed in
      // unparseable, or a stream dropped by the network. API errors (already
      // retried by the SDK) and client errors such as missing credentials are
      // fatal.
      if (!isTransientStreamError(err) || unparseableRetries++ >= 2) throw err;
      turn--;
      continue;
    }

    usage = addUsage(usage, response.model, response.usage);
    emit({ type: 'turn', turn, costUsd: usage.costUsd });

    // A refusal or truncation can cut a tool call off mid-input: never run that turn's tools.
    if (response.stop_reason === 'refusal') return done('refusal');
    if (response.stop_reason === 'max_tokens') return done('max_tokens');

    messages.push({ role: 'assistant', content: response.content as BetaContentBlockParam[] });
    const toolUses = response.content.filter((b): b is BetaToolUseBlock => b.type === 'tool_use');

    if (toolUses.length === 0) {
      if (nudged) return done('no_report');
      nudged = true;
      messages.push({
        role: 'user',
        content: `You stopped without calling ${SUBMIT_REPORT}. Call it now with your best assessment.`,
      });
      continue;
    }

    const results: BetaToolResultBlockParam[] = [];
    const outcome: { report: Report | null } = { report: null };

    // Run the turn's tool calls in parallel; return all results in ONE user message.
    await Promise.all(
      toolUses.map(async (use) => {
        if (use.name === SUBMIT_REPORT) {
          const parsed = Report.safeParse(use.input);
          if (parsed.success) {
            outcome.report = parsed.data;
            results.push({ type: 'tool_result', tool_use_id: use.id, content: 'Report accepted.' });
          } else {
            const issues = parsed.error.issues
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ');
            emit({ type: 'report_rejected', issues });
            results.push({
              type: 'tool_result',
              tool_use_id: use.id,
              is_error: true,
              content: `Report rejected: ${issues}. Fix these fields and call ${SUBMIT_REPORT} again.`,
            });
          }
          return;
        }
        if (!known.has(use.name)) {
          results.push({
            type: 'tool_result',
            tool_use_id: use.id,
            is_error: true,
            content: `Unknown tool ${use.name}.`,
          });
          return;
        }
        if (toolCalls.length >= maxToolCalls) {
          results.push({
            type: 'tool_result',
            tool_use_id: use.id,
            is_error: true,
            content: `Tool-call budget (${maxToolCalls}) used up. Call ${SUBMIT_REPORT} now with what you have.`,
          });
          return;
        }

        emit({ type: 'tool_call', name: use.name, input: use.input });
        const t0 = Date.now();
        // The MCP server validates arguments against its own schema and
        // returns isError on bad input, which goes back to the model as-is.
        const res = await opts.mcp.callTool({
          name: use.name,
          arguments: (use.input ?? {}) as Record<string, unknown>,
        });
        const blocks = (res.content ?? []) as { type: string; text?: string }[];
        let text = blocks
          .map((c) => (c.type === 'text' ? (c.text ?? '') : `[${c.type} content omitted]`))
          .join('\n');
        if (text.length > MAX_TOOL_OUTPUT_CHARS) {
          text = `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[truncated ${text.length - MAX_TOOL_OUTPUT_CHARS} chars; narrow the query]`;
        }
        const isError = res.isError === true;
        const trace = {
          turn,
          name: use.name,
          input: use.input,
          isError,
          outputChars: text.length,
          ms: Date.now() - t0,
        };
        toolCalls.push(trace);
        emit({ type: 'tool_result', name: use.name, isError, chars: text.length, ms: trace.ms });
        results.push({
          type: 'tool_result',
          tool_use_id: use.id,
          content: text,
          ...(isError && { is_error: true }),
        });
      }),
    );

    // Keep results in the same order as the tool_use blocks.
    const order = new Map(toolUses.map((u, i) => [u.id, i]));
    results.sort((a, b) => order.get(a.tool_use_id)! - order.get(b.tool_use_id)!);
    messages.push({ role: 'user', content: results });

    if (outcome.report) return done('reported', outcome.report);
    if (toolCalls.length >= maxToolCalls && ++turnsOverBudget > 2) return done('max_tool_calls');
  }
}
