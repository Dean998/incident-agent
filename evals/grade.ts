import type { InvestigationResult } from '../src/agent/agent.js';
import type { Expectation } from '../src/scenarios/builder.js';

export interface Check {
  name: string;
  pass: boolean;
  /** Critical checks decide pass/fail; the rest only lower the score. */
  critical: boolean;
  detail: string;
}

export interface Grade {
  pass: boolean;
  /** Fraction of all checks passed, 0..1. */
  score: number;
  checks: Check[];
}

const lower = (s: string) => s.toLowerCase();

/**
 * Deterministic grading against the scenario's hidden ground truth. No LLM
 * judge: every check is a string or set comparison, so a score change means
 * the agent changed, not the grader.
 */
export function grade(result: InvestigationResult, expected: Expectation): Grade {
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, critical: boolean, detail: string) =>
    checks.push({ name, pass, critical, detail });

  const r = result.report;
  add('report_submitted', r !== null, true, `stop reason: ${result.stopReason}`);
  if (!r) return finish(checks);

  const rootCause = lower(`${r.rootCause.service} ${r.rootCause.description}`);
  const everything = lower(
    [
      r.summary,
      r.rootCause.service,
      r.rootCause.description,
      r.impact,
      ...r.evidence.map((e) => e.detail),
      ...r.remediation,
    ].join(' '),
  );

  add(
    'incident_flag',
    r.incident === expected.incident,
    true,
    `said incident=${r.incident}, expected ${expected.incident}`,
  );
  add(
    'category',
    expected.categories.includes(r.rootCause.category),
    true,
    `said ${r.rootCause.category}, expected ${expected.categories.join(' | ')}`,
  );
  const culprit = expected.culprit.find((c) => rootCause.includes(lower(c)));
  add(
    'culprit',
    culprit !== undefined,
    true,
    culprit ? `named ${culprit}` : `root cause names none of: ${expected.culprit.join(', ')}`,
  );

  for (const group of expected.mustMention) {
    const hit = group.anyOf.find((s) => everything.includes(lower(s)));
    add(
      `mentions:${group.anyOf[0]}`,
      hit !== undefined,
      group.kind === 'evidence',
      hit ? `found "${hit}"` : `none of: ${group.anyOf.join(', ')}`,
    );
  }

  for (const herring of expected.notTheCause ?? []) {
    add(
      `not_blamed:${herring}`,
      !rootCause.includes(lower(herring)),
      true,
      `root cause must not blame ${herring}`,
    );
  }

  const used = new Set(result.toolCalls.map((t) => t.name));
  for (const tool of expected.requiredTools ?? []) {
    add(`used:${tool}`, used.has(tool), false, used.has(tool) ? 'used' : 'never called');
  }
  add('evidence_items', r.evidence.length >= 2, false, `${r.evidence.length} evidence items`);
  return finish(checks);
}

function finish(checks: Check[]): Grade {
  return {
    pass: checks.filter((c) => c.critical).every((c) => c.pass),
    score: checks.filter((c) => c.pass).length / checks.length,
    checks,
  };
}
