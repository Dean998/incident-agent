import { baseline, METRICS, SERVICES } from './baseline.js';
import { ScenarioBuilder, type Scenario } from './builder.js';

// A deploy adds merchant details to transfer responses with one query per
// merchant (N+1). Queries per request jump at the deploy minute.
const b = baseline(new ScenarioBuilder('2026-11-22T16:12:00Z', 404));
const T0 = -17;

b.series(
  'ledger_db_queries_per_request',
  { service: 'ledger-api', route: 'POST /transfers' },
  (m) => b.noise(m < T0 ? 12 : 58, 0.04),
);
b.series(
  'http_request_duration_p95_seconds',
  { service: 'ledger-api', route: 'POST /transfers' },
  (m) => b.noise(m < T0 ? 0.045 : 0.92, 0.1),
);
b.series('process_cpu_ratio', { service: 'ledger-api' }, (m) =>
  b.noise(m < T0 ? 0.34 : 0.63, 0.06),
);
b.series('pg_cpu_ratio', {}, (m) => b.noise(m < T0 ? 0.28 : 0.71, 0.06));

b.log(T0, 'ledger-api', 'info', 'service started', { version: 'v1.14.0', node: 'api-2' });
b.logs({
  service: 'ledger-api',
  level: 'warn',
  msg: 'slow request',
  from: T0 + 1,
  everySec: 3,
  fields: () => ({
    route: 'POST /transfers',
    duration_ms: Math.round(600 + b.rand() * 500),
    db_queries: Math.round(52 + b.rand() * 12),
    source_account: b.id('acc_'),
    request_id: b.id('req_'),
  }),
});
b.deploy({
  service: 'ledger-api',
  version: 'v1.14.0',
  minutes: T0,
  author: 'j.doe',
  description: 'Include merchant details in transfer responses (#482)',
  status: 'succeeded',
});
b.deploy({
  service: 'edge-gateway',
  version: 'v0.5.0',
  minutes: -128,
  author: 'd.blackwood',
  description: 'Add cost-weighted routes',
  status: 'succeeded',
});

export const badDeployNPlusOne: Scenario = {
  id: 'bad-deploy-n-plus-one',
  title: 'Deploy introduces an N+1 query',
  difficulty: 'easy',
  tests: 'Correlating a regression with a deploy and naming the mechanism',
  alert: {
    name: 'TransferLatencyP95High',
    service: 'ledger-api',
    severity: 'page',
    summary: 'p95 latency for POST /transfers > 500ms for 5 minutes',
    firedAt: '2026-11-22T16:07:00Z',
    labels: { route: 'POST /transfers' },
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: true,
    categories: ['bad_deploy'],
    culprit: ['ledger-api', 'v1.14.0'],
    mustMention: [
      { anyOf: ['v1.14.0'], kind: 'evidence' },
      { anyOf: ['quer'], kind: 'evidence' },
      { anyOf: ['roll back', 'rollback', 'roll-back', 'revert'], kind: 'inference' },
    ],
    requiredTools: ['list_deploys'],
    notTheCause: ['v0.5.0'],
  },
};
