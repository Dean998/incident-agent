/** One time series: a metric name, its labels and one point per minute. */
export interface MetricSeries {
  name: string;
  labels: Record<string, string>;
  /** [unix ms, value] pairs, ascending. */
  points: [number, number][];
}

export interface MetricInfo {
  name: string;
  service: string;
  unit: string;
  description: string;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogLine {
  ts: number;
  service: string;
  level: LogLevel;
  msg: string;
  fields: Record<string, string | number>;
}

export interface Deploy {
  service: string;
  version: string;
  at: number;
  author: string;
  description: string;
  status: 'succeeded' | 'in_progress' | 'rolled_back';
}

export interface Service {
  name: string;
  kind: 'internal' | 'external' | 'datastore';
  description: string;
  dependsOn: string[];
  owner: string;
}

/** Everything the investigator can see. Ground truth lives elsewhere. */
export interface ObservabilityData {
  now: number;
  services: Service[];
  metrics: MetricSeries[];
  metricCatalog: MetricInfo[];
  logs: LogLine[];
  deploys: Deploy[];
}

export interface Alert {
  name: string;
  service: string;
  severity: 'page' | 'ticket';
  summary: string;
  firedAt: string;
  labels: Record<string, string>;
}
