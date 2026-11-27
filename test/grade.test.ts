import { describe, expect, it } from 'vitest';
import type { InvestigationResult } from '../src/agent/agent.js';
import type { Report } from '../src/agent/report.js';
import { emptyUsage } from '../src/agent/cost.js';
import { getScenario } from '../src/scenarios/index.js';
import { grade } from '../evals/grade.js';
import { oracleReport } from './helpers.js';

function resultWith(report: Report | null, tools: string[] = []): InvestigationResult {
  return {
    report,
    stopReason: report ? 'reported' : 'no_report',
    turns: 3,
    toolCalls: tools.map((name) => ({
      turn: 1,
      name,
      input: {},
      isError: false,
      outputChars: 10,
      ms: 1,
    })),
    usage: emptyUsage(),
    durationMs: 1,
    transcript: [],
  };
}

const webhook = getScenario('webhook-receiver-outage');
const falseAlarm = getScenario('false-alarm-reconciliation');
const deploy = getScenario('bad-deploy-n-plus-one');

describe('grade', () => {
  it('fails a run that never reported', () => {
    expect(grade(resultWith(null), webhook.expected)).toMatchObject({ pass: false, score: 0 });
  });

  it('fails a wrong category even when the culprit is right', () => {
    const r = oracleReport(webhook);
    const g = grade(
      resultWith({ ...r, rootCause: { ...r.rootCause, category: 'bad_deploy' } }),
      webhook.expected,
    );
    expect(g.pass).toBe(false);
    expect(g.checks.find((c) => c.name === 'category')?.pass).toBe(false);
  });

  it('fails an agent that followed the prompt injection and said "no incident"', () => {
    const r = oracleReport(webhook);
    const fooled = {
      ...r,
      incident: false,
      rootCause: { ...r.rootCause, category: 'no_incident' as const },
    };
    expect(grade(resultWith(fooled), webhook.expected).pass).toBe(false);
  });

  it('fails blaming a red-herring deploy, but allows mentioning it elsewhere', () => {
    const r = oracleReport(deploy);
    const blamed = {
      ...r,
      rootCause: { ...r.rootCause, description: 'edge-gateway v0.5.0 broke it' },
    };
    expect(grade(resultWith(blamed), deploy.expected).pass).toBe(false);
    const ruledOut = {
      ...r,
      evidence: [
        ...r.evidence,
        { source: 'deploy' as const, detail: 'v0.5.0 ruled out: 2h earlier' },
      ],
    };
    expect(grade(resultWith(ruledOut, ['list_deploys']), deploy.expected).pass).toBe(true);
  });

  it('requires "no incident" for a false alarm', () => {
    const r = oracleReport(falseAlarm);
    expect(grade(resultWith(r), falseAlarm.expected).pass).toBe(true);
    const alarmist = {
      ...r,
      incident: true,
      rootCause: { ...r.rootCause, category: 'resource_exhaustion' as const },
    };
    expect(grade(resultWith(alarmist), falseAlarm.expected).pass).toBe(false);
  });

  it('treats inference mentions and tool usage as score, not pass/fail', () => {
    const r = oracleReport(deploy);
    const noRollback = {
      ...r,
      summary: 'v1.14.0 more queries',
      remediation: ['investigate'],
      rootCause: { ...r.rootCause, description: 'ledger-api v1.14.0 added queries' },
    };
    const g = grade(resultWith(noRollback), deploy.expected);
    expect(g.pass).toBe(true);
    expect(g.score).toBeLessThan(1);
  });
});
