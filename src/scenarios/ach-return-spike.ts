import { baseline, METRICS, SERVICES } from './baseline.js';
import { ramp, ScenarioBuilder, type Scenario } from './builder.js';

// Infrastructure is fine. R01 (insufficient funds) returns spike, all on
// deposits into accounts opened hours ago from one routing number: a likely
// first-party fraud pattern for the risk team, not an outage.
const b = baseline(new ScenarioBuilder('2026-11-24T19:00:00Z', 606));
const T0 = -50;

b.series('ledger_ach_updates_per_minute', { kind: 'returned', return_code: 'R01' }, (m) =>
  b.noise(ramp(m, T0, T0 + 10, 0.4, 9.2), 0.15),
);

b.logs({
  service: 'ledger-worker',
  level: 'info',
  msg: 'ach update applied',
  from: T0,
  everySec: 7,
  fields: () => {
    const suspicious = b.rand() < 0.88;
    return {
      kind: 'returned',
      return_code: 'R01',
      transfer: b.id('tr_'),
      type: 'ach_pull',
      destination_account_age_hours: suspicious
        ? Math.round(1 + b.rand() * 20)
        : Math.round(200 + b.rand() * 4000),
      external_routing: suspicious ? '084106768' : b.pick(['021000021', '011000015', '026009593']),
    };
  },
});
b.logs({
  service: 'ledger-worker',
  level: 'info',
  msg: 'ach update applied',
  from: -b.windowMinutes,
  everySec: 2,
  fields: () => ({
    kind: 'settled',
    transfer: b.id('tr_'),
    type: b.pick(['ach_pull', 'ach_push']),
  }),
});
b.deploy({
  service: 'ledger-api',
  version: 'v1.13.2',
  minutes: -175,
  author: 'm.chen',
  description: 'Bump fastify to 5.12.8',
  status: 'succeeded',
});

export const achReturnSpike: Scenario = {
  id: 'ach-return-spike',
  title: 'R01 returns spike from newly opened accounts',
  difficulty: 'medium',
  tests: 'Recognising a business/data anomaly when every infrastructure signal is healthy',
  alert: {
    name: 'AchReturnRateHigh',
    service: 'ledger-worker',
    severity: 'ticket',
    summary: 'R01 returns > 5/min (1h average)',
    firedAt: '2026-11-24T18:50:00Z',
    labels: { return_code: 'R01' },
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: true,
    categories: ['data_issue'],
    culprit: ['ach', 'deposit', 'account', 'fraud', '084106768'],
    mustMention: [
      { anyOf: ['R01'], kind: 'evidence' },
      {
        anyOf: [
          '084106768',
          'account_age',
          'account age',
          'new account',
          'newly opened',
          'recently opened',
          'opened',
        ],
        kind: 'evidence',
      },
    ],
    notTheCause: ['v1.13.2'],
  },
};
