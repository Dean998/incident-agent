import { z } from 'zod';

export const CATEGORIES = [
  'dependency_outage',
  'bad_deploy',
  'resource_exhaustion',
  'lock_contention',
  'traffic_surge',
  'config_change',
  'data_issue',
  'no_incident',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const Report = z.object({
  summary: z.string().min(1).describe('Two or three sentences a human on-call can act on.'),
  incident: z.boolean().describe('false if this is a false alarm or expected behaviour'),
  rootCause: z.object({
    category: z.enum(CATEGORIES),
    service: z
      .string()
      .min(1)
      .describe('The component at fault: a service, dependency, account, tenant or endpoint.'),
    description: z.string().min(1).describe('The causal chain from root cause to the alert.'),
  }),
  evidence: z
    .array(
      z.object({
        source: z.enum(['metric', 'log', 'deploy', 'topology']),
        detail: z
          .string()
          .min(1)
          .describe('A specific observation with values and times from tool output.'),
      }),
    )
    .min(1),
  impact: z.string().min(1),
  remediation: z.array(z.string().min(1)).min(1).describe('Ordered next steps, most urgent first.'),
  confidence: z.enum(['low', 'medium', 'high']),
});
export type Report = z.infer<typeof Report>;

export function reportToMarkdown(r: Report): string {
  return [
    `## ${r.incident ? 'Incident' : 'No incident'}: ${r.rootCause.category} in ${r.rootCause.service} (confidence: ${r.confidence})`,
    '',
    r.summary,
    '',
    `**Root cause:** ${r.rootCause.description}`,
    '',
    `**Impact:** ${r.impact}`,
    '',
    '**Evidence**',
    ...r.evidence.map((e) => `- _${e.source}_: ${e.detail}`),
    '',
    '**Remediation**',
    ...r.remediation.map((s, i) => `${i + 1}. ${s}`),
  ].join('\n');
}
