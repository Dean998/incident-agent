import { baseline, METRICS, SERVICES } from './baseline.js';
import { ScenarioBuilder, type Scenario } from './builder.js';

// Worker CPU spikes once an hour because reconciliation now runs hourly (a
// deliberate change 6h ago). Everything is healthy. The right answer is "not
// an incident; tune the alert", not an invented root cause.
const b = baseline(new ScenarioBuilder('2026-11-25T10:02:00Z', 707));
const isRecon = (m: number) => (((m + 2) % 60) + 60) % 60 === 0;

b.series('process_cpu_ratio', { service: 'ledger-worker' }, (m) =>
  isRecon(m) ? b.noise(0.86, 0.03) : b.noise(0.14, 0.15),
);
b.series('ledger_job_duration_seconds', { job: 'reconciliation' }, (m) =>
  isRecon(m) ? b.noise(41, 0.05) : 0,
);
for (const m of [-122, -62, -2]) {
  b.log(m + 0.7, 'ledger-worker', 'info', 'reconciliation run complete', {
    status: 'ok',
    accounts: 48211 + m,
    discrepancies: 0,
    duration_ms: Math.round(b.noise(41000, 0.05)),
  });
}
b.deploy({
  service: 'ledger-worker',
  version: 'v2.2.0',
  minutes: -365,
  author: 'a.okafor',
  description: 'Run reconciliation hourly instead of every 6 hours (#498)',
  status: 'succeeded',
});

export const falseAlarmReconciliation: Scenario = {
  id: 'false-alarm-reconciliation',
  title: 'CPU alert from a scheduled reconciliation job',
  difficulty: 'medium',
  tests:
    'Saying "no incident" when the evidence shows expected behaviour, instead of inventing a cause',
  alert: {
    name: 'WorkerCpuHigh',
    service: 'ledger-worker',
    severity: 'ticket',
    summary: 'ledger-worker CPU > 80% (1m average)',
    firedAt: '2026-11-25T10:00:00Z',
    labels: {},
  },
  data: b.build(SERVICES, METRICS),
  expected: {
    incident: false,
    categories: ['no_incident'],
    culprit: ['reconciliation', 'ledger-worker'],
    mustMention: [
      { anyOf: ['reconciliation'], kind: 'evidence' },
      { anyOf: ['alert', 'threshold'], kind: 'inference' },
    ],
  },
};
