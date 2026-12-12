import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

type Metrics = Record<string, number | null>;
type Sample = { atMs: number; elapsedMs: number; phase: string } & Record<string, string | number | Metrics>;
const intervalMs = 500;
const round = (value: number) => Math.round(value * 100) / 100;

function getconf(key: string) {
  const n = Number(execFileSync('getconf', [key], { encoding: 'utf8' }));
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`Invalid getconf ${key}`);
  return n;
}

function readTask(pid: number) {
  try {
    const line = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // comm can contain both spaces and parentheses. The remaining fields start at 3.
    const fields = line.slice(line.lastIndexOf(') ') + 2).split(/\s+/);
    if (fields.length < 22 || ['Z', 'X'].includes(fields[0])) return null;
    return { ticks: +fields[11] + +fields[12], start: fields[19], pages: +fields[21] };
  } catch {
    return null;
  }
}

function readCpu() {
  // guest and guest_nice are already included in user and nice.
  const ticks = readFileSync('/proc/stat', 'utf8').split('\n', 1)[0].trim().split(/\s+/).slice(1, 9).map(Number);
  return { total: ticks.reduce((a, b) => a + b, 0), idle: ticks[3] + ticks[4] };
}

function readMemory() {
  const info = readFileSync('/proc/meminfo', 'utf8');
  const kib = (name: string) => Number(info.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1]);
  const total = kib('SwapTotal');
  return {
    availableMiB: round(kib('MemAvailable') / 1024),
    swapTotalMiB: round(total / 1024),
    swapUsedMiB: round((total - kib('SwapFree')) / 1024)
  };
}

function summarize(rows: Sample[], sources: string[]) {
  const result: Record<string, Record<string, { count: number; min: number | null; p50: number | null; p95: number | null; peak: number | null }>> = {};
  for (const source of sources) {
    result[source] = {};
    for (const key of Object.keys(rows[0]?.[source] as Metrics ?? {})) {
      const values = rows.map(row => (row[source] as Metrics)[key])
        .filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
      const percentile = (p: number) => values[Math.ceil(values.length * p) - 1] ?? null;
      result[source][key] = {
        count: values.length, min: values[0] ?? null, p50: percentile(0.5), p95: percentile(0.95), peak: percentile(1)
      };
    }
  }
  return result;
}

/** Read only the nominated processes. 100% task CPU means one fully occupied core. */
export function startMetrics({ server, db, nginx = [] }: { server: number; db: number; nginx?: number[] }) {
  const pids: Record<string, number> = { server, db, load: process.pid };
  nginx.forEach((pid, i) => { pids[`nginx${i}`] = pid; });
  const entries = Object.entries(pids);
  if (entries.some(([, pid]) => !Number.isSafeInteger(pid) || pid < 1)) throw new Error('Invalid metrics PID');
  const clockTicksPerSecond = getconf('CLK_TCK');
  const pageSizeBytes = getconf('PAGESIZE');
  const samples: Sample[] = [];
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let priorTime = start;
  let priorCpu = readCpu();
  const prior = Object.fromEntries(entries.map(([name, pid]) => [name, readTask(pid)]));
  let phase = 'startup';

  function sample() {
    const now = performance.now();
    const elapsed = now - priorTime;
    const cpu = readCpu();
    const total = cpu.total - priorCpu.total;
    const idle = cpu.idle - priorCpu.idle;
    const row: Sample = {
      atMs: round(now - start), elapsedMs: round(elapsed), phase,
      system: { cpuPct: total > 0 ? round(100 * (total - idle) / total) : null, ...readMemory() }
    };
    for (const [name, pid] of entries) {
      const before = prior[name];
      const task = before && readTask(pid);
      // Once missing or reused, never ascribe a replacement's data to this PID.
      if (!before || !task || task.start !== before.start) {
        prior[name] = null;
        row[name] = { cpuPct: null, rssMiB: null };
        continue;
      }
      row[name] = {
        cpuPct: elapsed > 0 ? round((task.ticks - before.ticks) * 100_000 / clockTicksPerSecond / elapsed) : null,
        rssMiB: round(task.pages * pageSizeBytes / 1_048_576)
      };
      prior[name] = task;
    }
    samples.push(row);
    priorCpu = cpu;
    priorTime = now;
  }

  let timer = setInterval(sample, intervalMs).unref();
  let stopped = false;
  function mark(next: string) {
    if (stopped || next === phase) return;
    clearInterval(timer);
    sample();
    phase = next;
    timer = setInterval(sample, intervalMs).unref();
  }
  function stop() {
    if (!stopped) {
      stopped = true;
      clearInterval(timer);
      sample();
    }
    const sources = ['system', ...Object.keys(pids)];
    const phases = Object.fromEntries([...new Set(samples.map(row => row.phase))].map(name =>
      [name, summarize(samples.filter(row => row.phase === name), sources)]
    ));
    return {
      intervalMs, startedAt, clockTicksPerSecond, pageSizeBytes, pids,
      overall: summarize(samples, sources), phases, samples
    };
  }
  return { mark, stop };
}
