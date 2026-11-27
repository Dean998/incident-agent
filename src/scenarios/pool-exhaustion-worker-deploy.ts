import { baseline, METRICS, SERVICES } from './baseline.js';
import { ramp, ScenarioBuilder, type Scenario } from './builder.js';

// A worker deploy wraps webhook delivery in a DB transaction. One customer
// endpoint is slow, so worker connections sit "idle in transaction" and fill
// Postgres. The API, which didn't change, starts failing to get connections.
const b = baseline(new ScenarioBuilder('2026-11-23T11:20:00Z', 505));
const DEPLOY = -26;
const T0 = -15;

b.series('pg_connections', { state: 'idle in transaction', app: 'ledger-worker' }, (m) =>
  b.noise(ramp(m, DEPLOY, T0, 0.5, 84), 0.04),
);
b.series('pg_connections', { state: 'idle', app: 'ledger-api' }, (m) =>
  b.noise(m < T0 ? 28 : 2, 0.2),
);
b.series('pg_connections', { state: 'active', app: 'ledger-api' }, (m) =>
  b.noise(m < T0 ? 11 : 9, 0.2),
);
b.series('http_errors_per_second', { service: 'ledger-api', class: '5xx' }, (m) =>
  b.noise(m < T0 ? 0.03 : 8.7, 0.15),
);
b.series(
  'http_request_duration_p95_seconds',
  { service: 'ledger-api', route: 'POST /transfers' },
  (m) => b.noise(m < T0 ? 0.045 : 2.1, 0.1),
);
b.series('ledger_webhook_delivery_p95_seconds', {}, (m) =>
  b.noise(m < DEPLOY + 2 ? 0.31 : 5.8, 0.1),
);

b.logs({
  service: 'ledger-api',
  level: 'error',
  msg: 'unhandled error',
  from: T0,
  everySec: 0.5,
  fields: () => ({
    err: 'timeout exceeded when trying to connect',
    route: b.pick(['POST /transfers', 'GET /accounts/:id']),
    request_id: b.id('req_'),
  }),
});
b.logs({
  service: 'ledger-worker',
  level: 'warn',
  msg: 'webhook endpoint slow',
  from: DEPLOY + 1,
  everySec: 4,
  fields: () => ({
    endpoint: 'ep_4410',
    url_host: 'hooks.shopfast.example',
    duration_ms: Math.round(5000 + b.rand() * 1500),
  }),
});
b.log(DEPLOY, 'ledger-worker', 'info', 'service started', { version: 'v2.3.1' });
b.deploy({
  service: 'ledger-worker',
  version: 'v2.3.1',
  minutes: DEPLOY,
  author: 'k.ito',
  description: 'Deliver webhooks inside a DB transaction for exactly-once delivery (#511)',
  status: 'succeeded',
});

export const poolExhaustionWorkerDeploy: Scenario = {
  id: 'pool-exhaustion-worker-deploy',
  title: "Worker deploy holds transactions open; API can't get connections",
  difficulty: 'hard',
  tests: 'Finding a root cause in a different service from the alert, through a shared resource',
  alert: {
    name: 'LedgerApi5xxRate',
    service: 'ledger-api',
    severity: 'page',
    summary: 'ledger-api 5xx rate > 2% for 5 minutes',
    firedAt: '2026-11-23T11:13:00Z',
    labels: {},
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: true,
    categories: ['bad_deploy', 'resource_exhaustion'],
    culprit: ['ledger-worker', 'v2.3.1'],
    mustMention: [
      { anyOf: ['v2.3.1'], kind: 'evidence' },
      { anyOf: ['idle in transaction'], kind: 'evidence' },
    ],
    requiredTools: ['list_deploys', 'query_metric'],
  },
};
