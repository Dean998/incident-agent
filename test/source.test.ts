import { describe, expect, it } from 'vitest';
import { QueryError, ScenarioSource } from '../src/observability/source.js';
import { parseTime } from '../src/observability/time.js';
import { SCENARIOS, getScenario } from '../src/scenarios/index.js';

const now = Date.parse('2026-11-20T14:30:00Z');
const webhook = new ScenarioSource(getScenario('webhook-receiver-outage').data);

describe('parseTime', () => {
  it('handles now, relative and ISO times', () => {
    expect(parseTime('now', now, 0)).toBe(now);
    expect(parseTime('-30m', now, 0)).toBe(now - 30 * 60_000);
    expect(parseTime('-2h', now, 0)).toBe(now - 2 * 3_600_000);
    expect(parseTime('2026-11-20T14:00:00Z', now, 0)).toBe(now - 30 * 60_000);
    expect(parseTime(undefined, now, 42)).toBe(42);
    expect(() => parseTime('yesterday', now, 0)).toThrow(/cannot parse/);
  });
});

describe('queryMetric', () => {
  it('summarises baseline vs the last 10 minutes and downsamples to 24 points', () => {
    const res = webhook.queryMetric({
      name: 'ledger_webhook_delivery_attempts_per_second',
      labels: { outcome: 'retry' },
    });
    const s = res.series[0]!;
    if (!('baselineAvg' in s)) throw new Error('expected data in window');
    expect(s.points.length).toBeLessThanOrEqual(24);
    expect(s.baselineAvg).toBeLessThan(0.2);
    expect(s.last10mAvg).toBeGreaterThan(3);
  });

  it('explains how to recover from an unknown metric or label', () => {
    expect(() => webhook.queryMetric({ name: 'webhook_failures' })).toThrow(QueryError);
    expect(() => webhook.queryMetric({ name: 'webhook_failures' })).toThrow(/list_metrics/);
    expect(() => webhook.queryMetric({ name: 'redis_up', labels: { host: 'x' } })).toThrow(
      /Available/,
    );
  });

  it('caps the number of series returned', () => {
    const res = webhook.queryMetric({ name: 'pg_connections' });
    expect(res.series.length).toBeLessThanOrEqual(12);
  });
});

describe('searchLogs', () => {
  it('groups lines into patterns with the dominant field values', () => {
    const res = webhook.searchLogs({ service: 'ledger-worker', level: 'warn' });
    const top = res.patterns[0]!;
    expect(top.msg).toBe('webhook delivery failed');
    expect(top.topFieldValues.endpoint).toMatch(/^ep_7f3a \(\d+\/\d+\)/);
    expect(top.topFieldValues.status).toMatch(/^503/);
    expect(res.totalMatches).toBeGreaterThan(500);
  });

  it('filters by level, substring and window, and caps raw lines at 50', () => {
    const errors = webhook.searchLogs({ level: 'error' });
    expect(errors.totalMatches).toBe(0);
    const old = webhook.searchLogs({ contains: 'ep_7f3a', start: '-3h', end: '-40m' });
    expect(old.totalMatches).toBe(0);
    expect(webhook.searchLogs({ limit: 500 }).latest.length).toBe(50);
  });

  it('rejects unknown services with the list of real ones', () => {
    expect(() => webhook.searchLogs({ service: 'payments' })).toThrow(/Services: edge-gateway/);
  });
});

describe('listDeploys', () => {
  it('defaults to the last 24h, newest first, with minutes ago', () => {
    const deploys = new ScenarioSource(getScenario('bad-deploy-n-plus-one').data).listDeploys({});
    expect(deploys.map((d) => d.version)).toEqual(['v1.14.0', 'v0.5.0']);
    expect(deploys[0]!.minutesAgo).toBe(17);
  });
});

describe('scenario integrity', () => {
  it.each(SCENARIOS.map((s) => [s.id, s] as const))(
    '%s is solvable from the data it exposes',
    (_id, s) => {
      const visible = JSON.stringify(s.data).toLowerCase();
      expect(s.data.services.map((x) => x.name)).toContain(s.alert.service);
      // Every "evidence" fact the grader requires must actually be in the data...
      for (const group of s.expected.mustMention.filter((g) => g.kind === 'evidence')) {
        expect(
          group.anyOf.some((a) => visible.includes(a.toLowerCase())),
          `${group.anyOf.join('|')}`,
        ).toBe(true);
      }
      // ...the culprit must be findable...
      expect(s.expected.culprit.some((c) => visible.includes(c.toLowerCase()))).toBe(true);
      // ...and red herrings must really be there to mislead.
      for (const herring of s.expected.notTheCause ?? [])
        expect(visible).toContain(herring.toLowerCase());
    },
  );

  it('never exposes the ground truth through the data', () => {
    for (const s of SCENARIOS) expect(Object.keys(s.data)).not.toContain('expected');
  });
});
