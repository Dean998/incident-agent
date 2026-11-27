import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageStreamParams,
  BetaStopReason,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { ModelClient } from '../src/agent/model.js';
import type { Report } from '../src/agent/report.js';
import type { Scenario } from '../src/scenarios/index.js';

let ids = 0;

export function toolUse(name: string, input: unknown): BetaContentBlock {
  return { type: 'tool_use', id: `toolu_${++ids}`, name, input } as unknown as BetaContentBlock;
}

export function text(t: string): BetaContentBlock {
  return { type: 'text', text: t, citations: null } as unknown as BetaContentBlock;
}

export function message(
  content: BetaContentBlock[],
  stop_reason: BetaStopReason = 'tool_use',
  usage = { input_tokens: 2_000, output_tokens: 300 },
): BetaMessage {
  return {
    id: `msg_${++ids}`,
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content,
    stop_reason,
    stop_sequence: null,
    usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
  } as unknown as BetaMessage;
}

/**
 * A scripted model. Each step sees the request it is answering, so tests can
 * assert on what the agent sent (tool results, request shape).
 */
export class FakeModel implements ModelClient {
  readonly requests: BetaMessageStreamParams[] = [];
  constructor(private readonly steps: ((req: BetaMessageStreamParams) => BetaMessage)[]) {}

  createMessage(params: BetaMessageStreamParams): Promise<BetaMessage> {
    // Snapshot: the agent keeps appending to the same messages array.
    this.requests.push(structuredClone(params));
    const step = this.steps[this.requests.length - 1] ?? this.steps[this.steps.length - 1];
    if (!step) throw new Error('FakeModel has no steps');
    return Promise.resolve(step(params));
  }
}

/** A report that states exactly the ground truth: what a perfect investigator would write. */
export function oracleReport(s: Scenario): Report {
  const mentions = s.expected.mustMention.map((g) => g.anyOf[0]).join(', ');
  return {
    summary: `${s.alert.name}: root cause found. Key facts: ${mentions}.`,
    incident: s.expected.incident,
    rootCause: {
      category: s.expected.categories[0]!,
      service: s.expected.culprit[0]!,
      description: `${s.expected.culprit[0]} caused the alert (${mentions}).`,
    },
    evidence: [
      { source: 'metric', detail: 'baseline vs last 10 minutes' },
      { source: 'log', detail: mentions },
    ],
    impact: 'See summary.',
    remediation: ['Mitigate', 'Follow up'],
    confidence: 'high',
  };
}

/** Text of every tool_result in the latest request. */
export function lastToolResults(req: BetaMessageStreamParams): string[] {
  const last = req.messages[req.messages.length - 1];
  if (!last?.content || typeof last.content === 'string') return [];
  return last.content.flatMap((b) =>
    b.type === 'tool_result' && typeof b.content === 'string' ? [b.content] : [],
  );
}
