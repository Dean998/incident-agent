import { baseline, METRICS, SERVICES } from './baseline.js';
import { ramp, ScenarioBuilder, type Scenario } from './builder.js';

// Redis goes down during maintenance. The gateway falls back to per-replica
// limits (4 replicas → up to 4× the quota), so the abusive tenant that used to
// be throttled floods the ledger. The alert fires on the ledger, two hops away.
const b = baseline(new ScenarioBuilder('2026-11-21T03:40:00Z', 303));
const T0 = -22;

b.series('redis_up', {}, (m) => (m < T0 ? 1 : 0));
b.series('gateway_ratelimit_backend_errors_per_second', {}, (m) =>
  m < T0 ? 0 : b.noise(305, 0.08),
);
b.series('gateway_requests_per_second', { outcome: 'rate_limited' }, (m) =>
  b.noise(m < T0 ? 2.1 : 0.4, 0.3),
);
b.series('gateway_requests_per_second', { outcome: 'proxied' }, (m) =>
  b.noise(m < T0 ? 121 : 305, 0.06),
);
b.series('gateway_rate_limited_per_second', { tenant: 'scraperbot' }, (m) =>
  b.noise(m < T0 ? 1.7 : 0.2, 0.4),
);
b.series('gateway_tenant_requests_per_second', { tenant: 'scraperbot' }, (m) =>
  b.noise(m < T0 ? 17 : 196, 0.08),
);
b.series('http_requests_per_second', { service: 'ledger-api', route: 'GET /accounts/:id' }, (m) =>
  b.noise(m < T0 ? 70 : 250, 0.06),
);
b.series('process_cpu_ratio', { service: 'ledger-api' }, (m) =>
  b.noise(ramp(m, T0, T0 + 4, 0.34, 0.96), 0.03),
);
b.series(
  'http_request_duration_p95_seconds',
  { service: 'ledger-api', route: 'GET /accounts/:id' },
  (m) => b.noise(ramp(m, T0, T0 + 4, 0.012, 0.38), 0.15),
);
b.series('pg_cpu_ratio', {}, (m) => b.noise(m < T0 ? 0.28 : 0.61, 0.08));

b.logs({
  service: 'edge-gateway',
  level: 'warn',
  msg: 'rate limit backend error',
  from: T0,
  everySec: 0.8,
  fields: () => ({
    error: 'rate limit backend unavailable: timed out after 50ms',
    policy: 'LocalFallback',
    replica: b.pick(['gw-0', 'gw-1', 'gw-2', 'gw-3']),
  }),
});
b.log(T0 + 3, 'edge-gateway', 'info', 'tenant traffic above baseline', {
  tenant: 'scraperbot',
  rps: 196,
  baseline_rps: 17,
});
b.deploy({
  service: 'redis',
  version: '8.2.1',
  minutes: T0 - 1,
  author: 'platform-bot',
  description: 'Upgrade Redis 8.0 → 8.2 (scheduled maintenance window)',
  status: 'in_progress',
});
b.deploy({
  service: 'edge-gateway',
  version: 'v0.5.0',
  minutes: -140,
  author: 'd.blackwood',
  description: 'Add cost-weighted routes',
  status: 'succeeded',
});

export const redisOutageGateway: Scenario = {
  id: 'redis-outage-gateway',
  title: 'Rate-limit store down; fallback lets an abusive tenant through',
  difficulty: 'hard',
  tests: 'Following a causal chain upstream, two hops from where the alert fired',
  alert: {
    name: 'LedgerApiCpuSaturated',
    service: 'ledger-api',
    severity: 'page',
    summary: 'ledger-api CPU > 90% for 10 minutes',
    firedAt: '2026-11-21T03:30:00Z',
    labels: {},
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: true,
    categories: ['dependency_outage'],
    culprit: ['redis'],
    mustMention: [
      { anyOf: ['redis'], kind: 'evidence' },
      { anyOf: ['fallback', 'LocalFallback', 'rate limit', 'rate-limit'], kind: 'evidence' },
      { anyOf: ['scraperbot'], kind: 'evidence' },
    ],
    notTheCause: ['v0.5.0'],
  },
};
