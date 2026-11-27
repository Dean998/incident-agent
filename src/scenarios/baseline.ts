import type { MetricInfo, Service } from '../observability/types.js';
import { ScenarioBuilder } from './builder.js';

/** The system under observation: the two services in this portfolio and their dependencies. */
export const SERVICES: Service[] = [
  {
    name: 'edge-gateway',
    kind: 'internal',
    description:
      'Rust API gateway: API-key auth and per-tenant rate limiting (4 replicas). Limits live in Redis; on Redis errors each replica falls back to local in-memory limits.',
    dependsOn: ['redis', 'ledger-api'],
    owner: 'platform-team',
  },
  {
    name: 'redis',
    kind: 'datastore',
    description: 'Shared rate-limit state for all gateway replicas.',
    dependsOn: [],
    owner: 'platform-team',
  },
  {
    name: 'ledger-api',
    kind: 'internal',
    description:
      'Payments ledger HTTP API (Fastify). Creates transfers in one Postgres transaction each, locking the accounts involved.',
    dependsOn: ['postgres'],
    owner: 'payments-team',
  },
  {
    name: 'ledger-worker',
    kind: 'internal',
    description:
      'Background jobs: ACH batch submission, bank polling, outbox relay, webhook delivery, reconciliation.',
    dependsOn: ['postgres', 'bank-ach-network', 'customer-webhook-endpoints'],
    owner: 'payments-team',
  },
  {
    name: 'postgres',
    kind: 'datastore',
    description: 'Primary database for ledger-api and ledger-worker. max_connections = 100.',
    dependsOn: [],
    owner: 'platform-team',
  },
  {
    name: 'bank-ach-network',
    kind: 'external',
    description: 'Partner bank: receives ACH batches, reports settlements and returns.',
    dependsOn: [],
    owner: 'external',
  },
  {
    name: 'customer-webhook-endpoints',
    kind: 'external',
    description: "Customers' HTTPS endpoints that receive signed webhooks.",
    dependsOn: [],
    owner: 'external',
  },
];

export const METRICS: MetricInfo[] = [
  {
    name: 'http_requests_per_second',
    service: 'ledger-api',
    unit: 'req/s',
    description: 'Request rate by route',
  },
  {
    name: 'http_request_duration_p95_seconds',
    service: 'ledger-api',
    unit: 's',
    description: 'p95 latency by route',
  },
  {
    name: 'http_errors_per_second',
    service: 'ledger-api',
    unit: 'req/s',
    description: 'Responses by status class (4xx, 5xx)',
  },
  {
    name: 'ledger_db_queries_per_request',
    service: 'ledger-api',
    unit: 'queries',
    description: 'Average SQL statements per request, by route',
  },
  {
    name: 'process_cpu_ratio',
    service: 'ledger-api',
    unit: 'ratio',
    description: 'CPU usage (0-1) by service',
  },
  {
    name: 'ledger_outbox_lag_seconds',
    service: 'ledger-worker',
    unit: 's',
    description: 'Age of the oldest unpublished outbox event',
  },
  {
    name: 'ledger_webhook_delivery_attempts_per_second',
    service: 'ledger-worker',
    unit: 'attempts/s',
    description: 'Webhook delivery attempts by outcome (delivered, retry, dead)',
  },
  {
    name: 'ledger_webhook_delivery_p95_seconds',
    service: 'ledger-worker',
    unit: 's',
    description: 'p95 time to deliver one webhook',
  },
  {
    name: 'ledger_ach_updates_per_minute',
    service: 'ledger-worker',
    unit: 'updates/min',
    description: 'Bank updates applied, by kind and return code',
  },
  {
    name: 'ledger_job_duration_seconds',
    service: 'ledger-worker',
    unit: 's',
    description: 'Background job run duration by job',
  },
  {
    name: 'ledger_reconciliation_discrepancies',
    service: 'ledger-worker',
    unit: 'count',
    description: 'Discrepancies found by the latest reconciliation',
  },
  {
    name: 'pg_connections',
    service: 'postgres',
    unit: 'connections',
    description: 'Connections by state and application',
  },
  {
    name: 'pg_lock_waits',
    service: 'postgres',
    unit: 'waiting backends',
    description: 'Backends waiting on a lock, by lock type',
  },
  {
    name: 'pg_cpu_ratio',
    service: 'postgres',
    unit: 'ratio',
    description: 'Database CPU usage (0-1)',
  },
  {
    name: 'gateway_requests_per_second',
    service: 'edge-gateway',
    unit: 'req/s',
    description: 'Requests by outcome (proxied, rate_limited, unauthorized)',
  },
  {
    name: 'gateway_rate_limited_per_second',
    service: 'edge-gateway',
    unit: 'req/s',
    description: '429 responses by tenant',
  },
  {
    name: 'gateway_tenant_requests_per_second',
    service: 'edge-gateway',
    unit: 'req/s',
    description: 'Incoming requests by tenant',
  },
  {
    name: 'gateway_ratelimit_backend_errors_per_second',
    service: 'edge-gateway',
    unit: 'errors/s',
    description: 'Failed rate-limit checks against Redis',
  },
  {
    name: 'redis_up',
    service: 'redis',
    unit: 'bool',
    description: '1 if the Redis health check passes',
  },
];

export const TENANTS = ['acme', 'bigco', 'shopfast', 'payroll-co', 'scraperbot'] as const;

/**
 * A healthy system: steady metrics with noise, background log chatter and a
 * little harmless noise (occasional retries, client disconnects). Scenarios
 * override parts of it.
 */
export function baseline(b: ScenarioBuilder): ScenarioBuilder {
  const n = (v: number, pct?: number) => () => b.noise(v, pct);
  for (const [route, rps, p95, queries] of [
    ['POST /transfers', 35, 0.045, 12],
    ['GET /accounts/:id', 70, 0.012, 2],
    ['GET /transfers/:id', 15, 0.01, 2],
  ] as const) {
    b.series('http_requests_per_second', { service: 'ledger-api', route }, n(rps));
    b.series('http_request_duration_p95_seconds', { service: 'ledger-api', route }, n(p95, 0.12));
    b.series('ledger_db_queries_per_request', { service: 'ledger-api', route }, n(queries, 0.02));
  }
  b.series('http_errors_per_second', { service: 'ledger-api', class: '4xx' }, n(1.2, 0.3));
  b.series('http_errors_per_second', { service: 'ledger-api', class: '5xx' }, n(0.03, 0.5));
  b.series('process_cpu_ratio', { service: 'ledger-api' }, n(0.34, 0.08));
  b.series('process_cpu_ratio', { service: 'ledger-worker' }, n(0.14, 0.15));
  b.series('process_cpu_ratio', { service: 'edge-gateway' }, n(0.09, 0.15));

  b.series('ledger_outbox_lag_seconds', {}, n(0.4, 0.4));
  b.series('ledger_webhook_delivery_attempts_per_second', { outcome: 'delivered' }, n(6.1, 0.1));
  b.series('ledger_webhook_delivery_attempts_per_second', { outcome: 'retry' }, n(0.05, 0.6));
  b.series('ledger_webhook_delivery_attempts_per_second', { outcome: 'dead' }, () => 0);
  b.series('ledger_webhook_delivery_p95_seconds', {}, n(0.31, 0.15));
  b.series('ledger_ach_updates_per_minute', { kind: 'settled', return_code: '' }, n(41, 0.1));
  for (const [code, rate] of [
    ['R01', 0.4],
    ['R02', 0.15],
    ['R03', 0.1],
    ['R10', 0.05],
  ] as const) {
    b.series(
      'ledger_ach_updates_per_minute',
      { kind: 'returned', return_code: code },
      n(rate, 0.8),
    );
  }
  b.series('ledger_job_duration_seconds', { job: 'outbox-relay' }, n(0.012, 0.3));
  b.series('ledger_job_duration_seconds', { job: 'webhook-dispatch' }, n(0.4, 0.3));
  b.series('ledger_job_duration_seconds', { job: 'reconciliation' }, () => 0);
  b.series('ledger_reconciliation_discrepancies', {}, () => 0);

  b.series('pg_connections', { state: 'active', app: 'ledger-api' }, n(11, 0.2));
  b.series('pg_connections', { state: 'idle', app: 'ledger-api' }, n(28, 0.1));
  b.series('pg_connections', { state: 'active', app: 'ledger-worker' }, n(3, 0.4));
  b.series('pg_connections', { state: 'idle', app: 'ledger-worker' }, n(12, 0.1));
  b.series('pg_connections', { state: 'idle in transaction', app: 'ledger-worker' }, n(0.5, 1));
  b.series('pg_lock_waits', { lock: 'transactionid' }, n(0.2, 1));
  b.series('pg_lock_waits', { lock: 'relation' }, n(0.05, 1));
  b.series('pg_cpu_ratio', {}, n(0.28, 0.1));

  b.series('gateway_requests_per_second', { outcome: 'proxied' }, n(121, 0.06));
  b.series('gateway_requests_per_second', { outcome: 'rate_limited' }, n(2.1, 0.4));
  b.series('gateway_requests_per_second', { outcome: 'unauthorized' }, n(0.3, 0.5));
  for (const [tenant, rps, limited] of [
    ['acme', 38, 0.1],
    ['bigco', 44, 0],
    ['shopfast', 21, 0.3],
    ['payroll-co', 3, 0],
    ['scraperbot', 17, 1.7],
  ] as const) {
    b.series('gateway_tenant_requests_per_second', { tenant }, n(rps, 0.1));
    b.series('gateway_rate_limited_per_second', { tenant }, n(limited, 0.5));
  }
  b.series('gateway_ratelimit_backend_errors_per_second', {}, () => 0);
  b.series('redis_up', {}, () => 1);

  const start = -b.windowMinutes;
  b.logs({
    service: 'ledger-api',
    level: 'info',
    msg: 'request completed',
    from: start,
    everySec: 20,
    fields: () => ({
      route: b.pick(['POST /transfers', 'GET /accounts/:id', 'GET /transfers/:id']),
      status: b.pick([200, 200, 201]),
      duration_ms: Math.round(5 + b.rand() * 50),
      request_id: b.id('req_'),
    }),
  });
  b.logs({
    service: 'ledger-api',
    level: 'warn',
    msg: 'client closed request',
    from: start,
    everySec: 420,
    fields: () => ({ route: 'GET /accounts/:id' }),
  });
  b.logs({
    service: 'ledger-worker',
    level: 'info',
    msg: 'ach batch sent',
    from: start,
    everySec: 300,
    fields: () => ({ transfers: Math.round(150 + b.rand() * 80), batch: b.id('batch_') }),
  });
  b.logs({
    service: 'ledger-worker',
    level: 'warn',
    msg: 'webhook delivery failed',
    from: start,
    everySec: 240,
    fields: () => ({
      endpoint: 'ep_19c2',
      url_host: 'hooks.bigco.example',
      status: 500,
      attempt: 1,
    }),
  });
  b.logs({
    service: 'edge-gateway',
    level: 'info',
    msg: 'rate limited',
    from: start,
    everySec: 30,
    fields: () => ({ tenant: 'scraperbot', route: 'ledger-read', retry_after_s: 1 }),
  });
  b.logs({
    service: 'edge-gateway',
    level: 'info',
    msg: 'config reloaded',
    from: start,
    everySec: 3600,
  });
  return b;
}
