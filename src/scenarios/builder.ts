import type { Category } from '../agent/report.js';
import type {
  Alert,
  Deploy,
  LogLevel,
  LogLine,
  MetricInfo,
  MetricSeries,
  ObservabilityData,
  Service,
} from '../observability/types.js';

/** What a correct investigation must conclude. Never exposed through the tools. */
export interface Expectation {
  incident: boolean;
  /** Acceptable root-cause categories (usually one). */
  categories: Category[];
  /** The report's root cause must name one of these. */
  culprit: string[];
  /**
   * The report must mention one string from each group. "evidence" groups are
   * facts present in the data (a test checks they really are); "inference"
   * groups are conclusions the investigator has to draw.
   */
  mustMention: { anyOf: string[]; kind: 'evidence' | 'inference' }[];
  /** Tools a sound investigation can't skip. */
  requiredTools?: string[];
  /** Red herrings: must not appear in the root cause. */
  notTheCause?: string[];
}

export interface Scenario {
  id: string;
  title: string;
  difficulty: 'easy' | 'medium' | 'hard';
  /** What the scenario tests, for the eval report. */
  tests: string;
  alert: Alert;
  data: ObservabilityData;
  expected: Expectation;
}

/** mulberry32: a tiny seeded PRNG so every scenario is byte-for-byte reproducible. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear ramp from `before` to `after` between minute `from` and minute `to`. */
export function ramp(m: number, from: number, to: number, before: number, after: number): number {
  if (m <= from) return before;
  if (m >= to) return after;
  return before + ((after - before) * (m - from)) / (to - from);
}

const key = (name: string, labels: Record<string, string>) =>
  `${name}${JSON.stringify(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)))}`;

export class ScenarioBuilder {
  readonly now: number;
  readonly windowMinutes: number;
  readonly rand: () => number;
  private readonly metrics = new Map<string, MetricSeries>();
  private readonly logLines: LogLine[] = [];
  private readonly deployList: Deploy[] = [];

  constructor(nowIso: string, seed: number, windowHours = 3) {
    this.now = Date.parse(nowIso);
    this.windowMinutes = windowHours * 60;
    this.rand = prng(seed);
  }

  /** Absolute time of a minute offset from now (negative = past). */
  at(minutes: number): number {
    return this.now + minutes * 60_000;
  }

  /** ±pct multiplicative noise. */
  noise(value: number, pct = 0.06): number {
    return Math.max(0, value * (1 + (this.rand() * 2 - 1) * pct));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rand() * items.length)]!;
  }

  id(prefix: string, len = 8): string {
    let s = '';
    for (let i = 0; i < len; i++) s += Math.floor(this.rand() * 16).toString(16);
    return `${prefix}${s}`;
  }

  /** Defines (or replaces) a series sampled once a minute. `fn` gets minutes from now (≤ 0). */
  series(name: string, labels: Record<string, string>, fn: (m: number) => number): this {
    const points: [number, number][] = [];
    for (let m = -this.windowMinutes; m <= 0; m++) points.push([this.at(m), fn(m)]);
    this.metrics.set(key(name, labels), { name, labels, points });
    return this;
  }

  log(
    minutes: number,
    service: string,
    level: LogLevel,
    msg: string,
    fields: LogLine['fields'] = {},
  ): this {
    this.logLines.push({ ts: Math.round(this.at(minutes)), service, level, msg, fields });
    return this;
  }

  /** A repeating log line every `everySec` seconds (±30% jitter) between two minute offsets. */
  logs(spec: {
    service: string;
    level: LogLevel;
    msg: string;
    from: number;
    to?: number;
    everySec: number;
    fields?: (i: number) => LogLine['fields'];
  }): this {
    const end = spec.to ?? 0;
    let t = spec.from * 60 + this.rand() * spec.everySec;
    for (let i = 0; t <= end * 60; i++) {
      this.log(t / 60, spec.service, spec.level, spec.msg, spec.fields?.(i) ?? {});
      t += spec.everySec * (0.7 + this.rand() * 0.6);
    }
    return this;
  }

  deploy(d: Omit<Deploy, 'at'> & { minutes: number }): this {
    const { minutes, ...rest } = d;
    this.deployList.push({ ...rest, at: this.at(minutes) });
    return this;
  }

  build(services: Service[], catalog: MetricInfo[]): ObservabilityData {
    const metrics = [...this.metrics.values()];
    const names = new Set(metrics.map((m) => m.name));
    return {
      now: this.now,
      services,
      metrics,
      metricCatalog: catalog.filter((m) => names.has(m.name)),
      logs: [...this.logLines].sort((a, b) => a.ts - b.ts),
      deploys: this.deployList,
    };
  }
}
