import { hhmm, iso, parseTime } from './time.js';
import type {
  Deploy,
  LogLevel,
  LogLine,
  MetricSeries,
  ObservabilityData,
  Service,
} from './types.js';

/**
 * The read-only queries the MCP server exposes. Results are shaped for a
 * model, not a dashboard: summarised, capped in size, with the signal
 * (baseline vs recent, grouped log patterns with top field values) up front.
 * A tool that dumps 10,000 raw log lines wastes context and buries evidence.
 */
export interface ObservabilitySource {
  listServices(): Service[];
  listMetrics(service?: string): ReturnType<ScenarioSource['listMetrics']>;
  queryMetric(q: MetricQuery): ReturnType<ScenarioSource['queryMetric']>;
  searchLogs(q: LogQuery): ReturnType<ScenarioSource['searchLogs']>;
  listDeploys(q: {
    service?: string | undefined;
    since?: string | undefined;
  }): ReturnType<ScenarioSource['listDeploys']>;
}

export interface MetricQuery {
  name: string;
  labels?: Record<string, string> | undefined;
  start?: string | undefined;
  end?: string | undefined;
}

export interface LogQuery {
  service?: string | undefined;
  level?: LogLevel | undefined;
  contains?: string | undefined;
  start?: string | undefined;
  end?: string | undefined;
  limit?: number | undefined;
}

const MAX_POINTS = 24;
const MAX_SERIES = 12;
const MAX_FIELD_CHARS = 300;
const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];

export class QueryError extends Error {}

export class ScenarioSource implements ObservabilitySource {
  constructor(private readonly data: ObservabilityData) {}

  listServices(): Service[] {
    return this.data.services;
  }

  listMetrics(service?: string) {
    const catalog = this.data.metricCatalog.filter((m) => !service || m.service === service);
    if (service && catalog.length === 0) throw this.unknownService(service);
    return catalog.map((m) => {
      const series = this.data.metrics.filter((s) => s.name === m.name);
      const labelValues: Record<string, string[]> = {};
      for (const s of series) {
        for (const [k, v] of Object.entries(s.labels)) {
          const values = (labelValues[k] ??= []);
          if (!values.includes(v)) values.push(v);
        }
      }
      return { ...m, labels: labelValues };
    });
  }

  queryMetric(q: MetricQuery) {
    const { now } = this.data;
    const start = parseTime(q.start, now, now - 60 * 60_000);
    const end = parseTime(q.end, now, now);
    if (end <= start) throw new QueryError('end must be after start');

    const named = this.data.metrics.filter((s) => s.name === q.name);
    if (named.length === 0) {
      const similar = this.data.metricCatalog
        .map((m) => m.name)
        .filter(
          (n) => n.includes(q.name.split('_')[0] ?? '') || q.name.includes(n.split('_')[1] ?? '~'),
        );
      throw new QueryError(
        `unknown metric "${q.name}". ${similar.length ? `Similar: ${similar.slice(0, 6).join(', ')}. ` : ''}Use list_metrics to see what exists.`,
      );
    }
    const matching = named.filter((s) =>
      Object.entries(q.labels ?? {}).every(([k, v]) => s.labels[k] === v),
    );
    if (matching.length === 0) {
      throw new QueryError(
        `no "${q.name}" series match labels ${JSON.stringify(q.labels)}. Available: ${named
          .map((s) => JSON.stringify(s.labels))
          .join(' ')}`,
      );
    }

    const series = matching.slice(0, MAX_SERIES).map((s) => summarise(s, start, end));
    return {
      metric: q.name,
      window: `${iso(start)} to ${iso(end)}`,
      series,
      ...(matching.length > MAX_SERIES && {
        truncated: `${matching.length - MAX_SERIES} more series; filter by labels`,
      }),
    };
  }

  searchLogs(q: LogQuery) {
    const { now } = this.data;
    const start = parseTime(q.start, now, now - 60 * 60_000);
    const end = parseTime(q.end, now, now);
    if (q.service && !this.data.services.some((s) => s.name === q.service))
      throw this.unknownService(q.service);
    const minLevel = q.level ? LEVELS.indexOf(q.level) : 0;
    const needle = q.contains?.toLowerCase();

    const hits = this.data.logs.filter(
      (l) =>
        l.ts >= start &&
        l.ts <= end &&
        (!q.service || l.service === q.service) &&
        LEVELS.indexOf(l.level) >= minLevel &&
        (!needle || render(l).toLowerCase().includes(needle)),
    );

    // Group by (service, level, message) and show the most common values of
    // each field: "endpoint=ep_7f3a in 812 of 840" is the evidence, not the
    // 840 lines.
    const groups = new Map<string, LogLine[]>();
    for (const l of hits) {
      const key = `${l.service}|${l.level}|${l.msg}`;
      const list = groups.get(key);
      if (list) list.push(l);
      else groups.set(key, [l]);
    }
    const patterns = [...groups.values()]
      .sort((a, b) => b.length - a.length)
      .slice(0, 10)
      .map((lines) => {
        const first = lines[0]!;
        return {
          service: first.service,
          level: first.level,
          msg: first.msg,
          count: lines.length,
          firstSeen: iso(lines[0]!.ts),
          lastSeen: iso(lines[lines.length - 1]!.ts),
          topFieldValues: topFields(lines),
        };
      });

    const limit = Math.min(Math.max(q.limit ?? 10, 1), 50);
    return {
      window: `${iso(start)} to ${iso(end)}`,
      totalMatches: hits.length,
      patterns,
      latest: hits.slice(-limit).reverse().map(render),
    };
  }

  listDeploys(q: { service?: string | undefined; since?: string | undefined }) {
    const { now } = this.data;
    const since = parseTime(q.since, now, now - 24 * 3_600_000);
    if (q.service && !this.data.services.some((s) => s.name === q.service))
      throw this.unknownService(q.service);
    return this.data.deploys
      .filter((d) => d.at >= since && (!q.service || d.service === q.service))
      .sort((a, b) => b.at - a.at)
      .map((d: Deploy) => ({ ...d, at: iso(d.at), minutesAgo: Math.round((now - d.at) / 60_000) }));
  }

  private unknownService(name: string) {
    return new QueryError(
      `unknown service "${name}". Services: ${this.data.services.map((s) => s.name).join(', ')}`,
    );
  }
}

function round(v: number): number {
  return Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 1000) / 1000;
}

/** Downsamples to at most MAX_POINTS and compares the first half of the window with the last 10 minutes. */
function summarise(s: MetricSeries, start: number, end: number) {
  const pts = s.points.filter(([t]) => t >= start && t <= end);
  if (pts.length === 0) return { labels: s.labels, points: [], note: 'no data in window' };
  const values = pts.map(([, v]) => v);
  const half = values.slice(0, Math.max(1, Math.floor(values.length / 2)));
  const recent = pts.filter(([t]) => t > end - 10 * 60_000).map(([, v]) => v);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);

  const bucket = Math.ceil(pts.length / MAX_POINTS);
  const points: string[] = [];
  for (let i = 0; i < pts.length; i += bucket) {
    const chunk = pts.slice(i, i + bucket);
    points.push(`${hhmm(chunk[0]![0])} ${round(Math.max(...chunk.map(([, v]) => v)))}`);
  }
  return {
    labels: s.labels,
    min: round(Math.min(...values)),
    max: round(Math.max(...values)),
    baselineAvg: round(avg(half)),
    last10mAvg: round(avg(recent.length ? recent : values)),
    last: round(values[values.length - 1]!),
    points,
    ...(bucket > 1 && { resolution: `${bucket}m buckets (max shown)` }),
  };
}

function topFields(lines: LogLine[]) {
  const counts = new Map<string, Map<string, number>>();
  for (const l of lines) {
    for (const [k, v] of Object.entries(l.fields)) {
      const byValue = counts.get(k) ?? new Map<string, number>();
      const value = String(v).slice(0, MAX_FIELD_CHARS);
      byValue.set(value, (byValue.get(value) ?? 0) + 1);
      counts.set(k, byValue);
    }
  }
  const out: Record<string, string> = {};
  for (const [k, byValue] of counts) {
    const sorted = [...byValue.entries()].sort((a, b) => b[1] - a[1]);
    // Fields that differ on every line (ids, durations) are noise here.
    if (sorted.length > 20 && sorted[0]![1] < lines.length * 0.2) {
      out[k] = `${sorted.length} distinct values`;
      continue;
    }
    out[k] = sorted
      .slice(0, 3)
      .map(([v, n]) => `${v} (${n}/${lines.length})`)
      .join(', ');
  }
  return out;
}

function render(l: LogLine): string {
  const fields = Object.entries(l.fields)
    .map(([k, v]) => `${k}=${String(v).slice(0, MAX_FIELD_CHARS)}`)
    .join(' ');
  return `${iso(l.ts)} ${l.service} ${l.level.toUpperCase()} ${l.msg}${fields ? ` ${fields}` : ''}`;
}
