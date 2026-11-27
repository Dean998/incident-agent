import type { BetaUsage } from '@anthropic-ai/sdk/resources/beta/messages/messages';

/** USD per million tokens (first-party API list prices, checked 2026-11). Cache writes: 5-minute TTL. */
const PRICES: Record<
  string,
  { input: number; output: number; cacheWrite: number; cacheRead: number }
> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  /** Models whose price we don't know; their cost is not included. */
  unpricedModels: string[];
}

export function emptyUsage(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    costUsd: 0,
    unpricedModels: [],
  };
}

/** Adds one response's usage. Priced by the model that actually served it (fallbacks can change it). */
export function addUsage(totals: UsageTotals, model: string, usage: BetaUsage): UsageTotals {
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  const write = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const price = PRICES[model];
  const cost = price
    ? (input * price.input +
        output * price.output +
        write * price.cacheWrite +
        read * price.cacheRead) /
      1e6
    : 0;
  return {
    inputTokens: totals.inputTokens + input,
    outputTokens: totals.outputTokens + output,
    cacheWriteTokens: totals.cacheWriteTokens + write,
    cacheReadTokens: totals.cacheReadTokens + read,
    costUsd: totals.costUsd + cost,
    unpricedModels:
      price || totals.unpricedModels.includes(model)
        ? totals.unpricedModels
        : [...totals.unpricedModels, model],
  };
}
