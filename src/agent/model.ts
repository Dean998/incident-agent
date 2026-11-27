import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaMessage,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';

/** The one call the agent makes. An interface so tests can script the model. */
export interface ModelClient {
  createMessage(params: BetaMessageStreamParams): Promise<BetaMessage>;
}

/** Streams each turn (long turns don't hit HTTP timeouts) and returns the final message. */
export class AnthropicModelClient implements ModelClient {
  constructor(private readonly client: Anthropic = new Anthropic()) {}

  createMessage(params: BetaMessageStreamParams): Promise<BetaMessage> {
    return this.client.beta.messages.stream(params).finalMessage();
  }
}

/** A one-line, actionable explanation of an API failure, most specific first. */
export function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) {
    return 'The API key was rejected (401). Check ANTHROPIC_API_KEY.';
  }
  if (err instanceof Anthropic.RateLimitError) {
    return 'Rate limited (429) after the SDK retries. Wait, or lower --repeat / concurrency.';
  }
  if (err instanceof Anthropic.APIError) return `API error ${err.status}: ${err.message}`;
  if (err instanceof Anthropic.AnthropicError) {
    // Raised before any request is sent, e.g. when no credentials are configured.
    return `${err.message}\n  Set ANTHROPIC_API_KEY (or run \`ant auth login\`) and try again.`;
  }
  return err instanceof Error ? err.message : String(err);
}
