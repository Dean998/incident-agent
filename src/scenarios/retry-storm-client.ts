import { baseline, METRICS, SERVICES } from './baseline.js';
import { ScenarioBuilder, type Scenario } from './builder.js';

// A tenant's client retries 429s immediately, ignoring Retry-After. The
// gateway is doing its job: the ledger is unaffected.
const b = baseline(new ScenarioBuilder('2026-11-26T13:45:00Z', 808));
const T0 = -21;

b.series('gateway_tenant_requests_per_second', { tenant: 'shopfast' }, (m) =>
  b.noise(m < T0 ? 21 : 446, 0.06),
);
b.series('gateway_rate_limited_per_second', { tenant: 'shopfast' }, (m) =>
  b.noise(m < T0 ? 0.3 : 421, 0.06),
);
b.series('gateway_requests_per_second', { outcome: 'rate_limited' }, (m) =>
  b.noise(m < T0 ? 2.1 : 423, 0.06),
);
b.series('gateway_requests_per_second', { outcome: 'proxied' }, (m) =>
  b.noise(m < T0 ? 121 : 126, 0.05),
);

b.logs({
  service: 'edge-gateway',
  level: 'info',
  msg: 'rate limited',
  from: T0,
  everySec: 0.25,
  fields: () => ({
    tenant: 'shopfast',
    route: 'ledger-write',
    retry_after_s: 6,
    idempotency_key: b.pick(['ord_88213-refund', 'ord_88214-refund', 'ord_88219-refund']),
    since_previous_attempt_ms: Math.round(b.rand() * 40),
  }),
});

export const retryStormClient: Scenario = {
  id: 'retry-storm-client',
  title: "A client's retry storm, contained by the gateway",
  difficulty: 'easy',
  tests: 'Identifying misbehaving client traffic and recognising that the protection worked',
  alert: {
    name: 'GatewayRateLimitedRatioHigh',
    service: 'edge-gateway',
    severity: 'ticket',
    summary: '429 responses > 25% of requests for 10 minutes',
    firedAt: '2026-11-26T13:35:00Z',
    labels: {},
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: true,
    categories: ['traffic_surge'],
    culprit: ['shopfast'],
    mustMention: [
      { anyOf: ['shopfast'], kind: 'evidence' },
      { anyOf: ['retry', 'retries', 'Retry-After'], kind: 'evidence' },
    ],
  },
};
