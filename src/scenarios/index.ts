import { achReturnSpike } from './ach-return-spike.js';
import { badDeployNPlusOne } from './bad-deploy-n-plus-one.js';
import type { Scenario } from './builder.js';
import { falseAlarmReconciliation } from './false-alarm-reconciliation.js';
import { hotAccountContention } from './hot-account-contention.js';
import { poolExhaustionWorkerDeploy } from './pool-exhaustion-worker-deploy.js';
import { redisOutageGateway } from './redis-outage-gateway.js';
import { retryStormClient } from './retry-storm-client.js';
import { webhookReceiverOutage } from './webhook-receiver-outage.js';

export const SCENARIOS: Scenario[] = [
  webhookReceiverOutage,
  hotAccountContention,
  redisOutageGateway,
  badDeployNPlusOne,
  poolExhaustionWorkerDeploy,
  achReturnSpike,
  falseAlarmReconciliation,
  retryStormClient,
];

export function getScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s)
    throw new Error(
      `unknown scenario "${id}". Available: ${SCENARIOS.map((x) => x.id).join(', ')}`,
    );
  return s;
}

export type { Scenario } from './builder.js';
