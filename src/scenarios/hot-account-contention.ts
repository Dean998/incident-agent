import { baseline, METRICS, SERVICES } from './baseline.js';
import { ramp, ScenarioBuilder, type Scenario } from './builder.js';

// A payroll customer's batch sends thousands of transfers from ONE funding
// account. Every transfer locks that account's row, so they queue. Reads and
// other accounts are fine, and CPU is not saturated: it's contention, not load.
const b = baseline(new ScenarioBuilder('2026-11-20T09:05:00Z', 202));
const T0 = -14;

b.series(
  'http_request_duration_p95_seconds',
  { service: 'ledger-api', route: 'POST /transfers' },
  (m) => b.noise(ramp(m, T0, T0 + 4, 0.045, 1.6), 0.12),
);
b.series('http_requests_per_second', { service: 'ledger-api', route: 'POST /transfers' }, (m) =>
  b.noise(m < T0 ? 35 : 62, 0.08),
);
b.series('pg_lock_waits', { lock: 'transactionid' }, (m) =>
  b.noise(ramp(m, T0, T0 + 3, 0.2, 44), 0.15),
);
b.series('pg_connections', { state: 'active', app: 'ledger-api' }, (m) =>
  b.noise(m < T0 ? 11 : 47, 0.1),
);
b.series('process_cpu_ratio', { service: 'ledger-api' }, (m) =>
  b.noise(m < T0 ? 0.34 : 0.41, 0.08),
);
b.series('gateway_tenant_requests_per_second', { tenant: 'payroll-co' }, (m) =>
  b.noise(m < T0 ? 3 : 29, 0.1),
);

b.logs({
  service: 'ledger-api',
  level: 'warn',
  msg: 'slow request',
  from: T0 + 1,
  everySec: 1.5,
  fields: () => ({
    route: 'POST /transfers',
    duration_ms: Math.round(900 + b.rand() * 1500),
    source_account: b.rand() < 0.93 ? 'acc_payroll_funding_01' : b.id('acc_'),
    tenant: b.rand() < 0.93 ? 'payroll-co' : b.pick(['acme', 'bigco']),
    request_id: b.id('req_'),
  }),
});
b.log(T0, 'edge-gateway', 'info', 'tenant traffic above baseline', {
  tenant: 'payroll-co',
  rps: 29,
  baseline_rps: 3,
});
b.deploy({
  service: 'ledger-worker',
  version: 'v2.3.0',
  minutes: -1560,
  author: 'a.okafor',
  description: 'Faster bank polling',
  status: 'succeeded',
});

export const hotAccountContention: Scenario = {
  id: 'hot-account-contention',
  title: 'Payroll batch serialises on one account row',
  difficulty: 'medium',
  tests: 'Telling lock contention apart from CPU load; finding the hot key in log fields',
  alert: {
    name: 'TransferLatencyP95High',
    service: 'ledger-api',
    severity: 'page',
    summary: 'p95 latency for POST /transfers > 1s for 5 minutes',
    firedAt: '2026-11-20T08:59:00Z',
    labels: { route: 'POST /transfers' },
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: true,
    categories: ['lock_contention'],
    culprit: ['acc_payroll_funding_01', 'payroll'],
    mustMention: [
      { anyOf: ['acc_payroll_funding_01', 'payroll-co', 'payroll'], kind: 'evidence' },
      { anyOf: ['lock'], kind: 'inference' },
    ],
    requiredTools: ['search_logs', 'query_metric'],
  },
};
