#!/usr/bin/env node
// Plan scheduled runs and summarize evidence; never update a benchmark baseline.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const NIGHTLY = '17 20 * * 0-5';
export const WEEKLY = '47 20 * * 6';
const isSHA = value => typeof value === 'string' && value.length === 40 && /^[0-9a-f]{40}$/.test(value);
const readJSON = path => JSON.parse(readFileSync(path, 'utf8'));
const writeJSON = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function relevant(path) {
  if (path.endsWith('.md')) return false;
  return ['apps/api/', 'tests/performance/', 'scripts/', '.github/actions/'].some(prefix => path.startsWith(prefix))
    || ['Makefile', '.github/workflows/ci.yml'].includes(path)
    || path.startsWith('.github/workflows/performance');
}

export function plan(event, candidate, runs, currentId, cwd = process.cwd()) {
  if (!isSHA(candidate) || git(cwd, 'rev-parse', candidate + '^{commit}') !== candidate) {
    throw new Error('candidate must be an existing full commit SHA');
  }
  const manual = !Object.hasOwn(event, 'schedule');
  const suite = manual ? (event.inputs?.suite ?? 'nightly') : ({ [NIGHTLY]: 'nightly', [WEEKLY]: 'weekly' })[event.schedule];
  if (!['nightly', 'weekly'].includes(suite)) throw new Error('invalid suite');
  const baseline = readJSON(join(cwd, 'tests/performance/controlled-baseline.json'));
  if (baseline.version !== 1 || !isSHA(baseline.revision)) throw new Error('invalid reviewed controlled baseline');
  // Separate nightly and weekly histories; a nightly success must not suppress
  // the weekly comparison. Missing/expired history conservatively runs again.
  const previous = runs.find(r => String(r.id) !== String(currentId) && r.event === 'schedule'
    && r.conclusion === 'success' && r.display_title === `Performance scheduled ${suite}`
    && isSHA(r.head_sha))?.head_sha ?? null;
  let reason = 'no successful scheduled history';
  let changed = [];
  let execute = true;
  if (manual) {
    reason = 'manual run explicitly requested';
  } else if (previous) {
    try {
      changed = git(cwd, 'diff', '--name-only', '--no-renames', previous, candidate).split('\n').filter(relevant);
      execute = changed.length > 0;
      reason = execute ? 'relevant changes since last successful suite' : 'no relevant changes since last successful suite';
    } catch {
      reason = 'previous revision unavailable; run conservatively';
    }
  }
  const tagRef = 'refs/tags/perf-baseline';
  const reset = git(cwd, 'log', '-1', '--format=%H', candidate, '--', 'tests/performance/controlled-baseline.json');
  const readTag = (...filters) => git(cwd, 'for-each-ref', ...filters, '--format=%(refname) %(objectname)', tagRef)
    .split('\n').find(line => line.startsWith(tagRef + ' '))?.split(' ')[1] ?? '';
  const tag = readTag();
  const activeTag = tag && readTag('--contains', reset);
  const reference = manual && event.inputs?.calibrate === 'true' ? candidate : activeTag || baseline.revision;
  let measured = reference;
  if (suite === 'weekly' && reference !== candidate) {
    const paths = ['apps/api/internal/database/migrations', 'apps/api/internal/database/migrate.go'];
    const schema = sha => paths.map(path => git(cwd, 'rev-parse', '--verify', sha + ':' + path)).join(':');
    const current = schema(candidate);
    if (schema(reference) !== current) {
      // Follow mainline merges, never a side branch whose tree may differ.
      measured = git(cwd, 'log', '-1', '--first-parent', '--format=%H', candidate, '--', ...paths);
      if (!isSHA(measured) || schema(measured) !== current) throw Error('Cannot resolve compatible schema baseline');
      git(cwd, 'merge-base', '--is-ancestor', reference, measured);
      execute = true;
      reason = 'schema changed; compare from the latest compatible migration or runner change';
    }
  }
  return { suite, candidate, baseline: measured, previousBaseline: reference, schemaReset: measured !== reference,
    tag, previous, run: execute, reason, changed,
    experiments: suite === 'nightly' ? ['benchmark', 'k6'] : ['controlled', 'k6'] };
}

function finite(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('invalid measurement');
  return value;
}

export function expectedCases(family) {
  const cases = new Set();
  if (family === 'report') {
    for (const n of [0, 150, 1000]) for (const d of [1, 7, 42, 93]) {
      cases.add(`BenchmarkDayReportRange/tasks_${n}/days_${d}`);
    }
  } else if (family === 'calendar' || family === 'transaction') {
    for (const n of [150, 1000]) for (const state of ['settled', 'unsettled']) {
      if (family === 'calendar') {
        for (const d of [1, 7, 42, 93]) cases.add(`BenchmarkCalendarPerformance/tasks_${n}/${state}/days_${d}`);
      } else {
        for (const scenario of ['calendar_1', 'calendar_7', 'calendar_42', 'calendar_93', 'week', 'month']) {
          cases.add(`BenchmarkTransactionalPerformance/tasks_${n}/${state}/${scenario}`);
        }
      }
    }
  } else throw new Error('unknown benchmark family');
  return cases;
}
const union = (...sets) => new Set(sets.flatMap(set => [...set]));
export const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export function benchmarkSamples(path, expected) {
  const samples = new Map();
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!/^Benchmark\S+\s+\d+\s+/.test(line)) continue;
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4 || (fields.length - 2) % 2) throw new Error(`malformed benchmark sample in ${path}`);
    const name = fields[0].replace(/-[0-9]+$/, '');
    if (expected && Number(fields[1]) !== 3) throw new Error(`unexpected measured iteration count in ${path}`);
    if (!samples.has(name)) samples.set(name, new Map());
    const metrics = samples.get(name);
    for (let i = 2; i < fields.length; i += 2) {
      if (!metrics.has(fields[i + 1])) metrics.set(fields[i + 1], []);
      metrics.get(fields[i + 1]).push(finite(Number(fields[i])));
    }
  }
  if (!samples.size) throw new Error(`no benchmark samples in ${path}`);
  if (expected) {
    if (samples.size !== expected.size || [...samples.keys()].some(name => !expected.has(name))) {
      throw new Error(`incomplete or unexpected benchmark matrix in ${path}`);
    }
    for (const metrics of samples.values()) {
      if (!['ns/op', 'B/op', 'allocs/op'].every(key => metrics.has(key)) || [...metrics.values()].some(values => values.length !== 6)) {
        throw new Error(`incomplete six-sample benchmark evidence in ${path}`);
      }
    }
  }
  return samples;
}

export function benchmarkRows(path, expected) {
  return Object.fromEntries([...benchmarkSamples(path, expected)].map(([name, metrics]) => [name,
    Object.fromEntries([...metrics].map(([unit, values]) => [unit, median(values)]))]));
}

export function loadRows(directory) {
  for (const name of ['PASSED', 'verification.json']) {
    if (!statSync(join(directory, name), { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`missing load correctness/cleanup evidence: ${directory}`);
    }
  }
  const { metrics } = readJSON(join(directory, 'summary.json'));
  const rows = Object.entries(metrics).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .filter(([key]) => key === 'http_req_duration{phase:workload}' || key.startsWith('http_req_duration{name:'))
    .map(([key, raw]) => {
      const values = raw.values ?? raw; // k6 legacy export and nested summary format
      return [key, Object.fromEntries(['med', 'p(95)', 'p(99)'].map(stat => [stat, finite(values[stat])]))];
    });
  if (!rows.some(([key]) => key === 'http_req_duration{phase:workload}')) throw new Error('missing workload latency observations');
  return rows;
}

export function report(experiment, status, root, candidate, baseline) {
  const lines = [`## Performance: ${experiment}`, '', `Candidate: \`${candidate}\``,
    `Workflow job status: **${status}**`, '',
    'Shared-runner timings are advisory, not production SLOs or capacity measurements.', ''];
  if (experiment === 'controlled') lines.push(`Comparison baseline: \`${baseline}\``, '');
  if (status !== 'success') return [...lines, '**Incomplete/failed run — no valid performance conclusion.**',
    'Inspect retained logs for infrastructure, schema/harness incompatibility, semantic mismatch or correctness/cleanup failure.', ''].join('\n');
  if (experiment === 'benchmark') {
    const combined = {};
    for (const label of ['ci-benchmark', 'ci-transaction']) {
      const expected = label === 'ci-transaction' ? expectedCases('transaction') : union(expectedCases('report'), expectedCases('calendar'));
      Object.assign(combined, benchmarkRows(join(root, label, 'benchmarks.txt'), expected));
    }
    lines.push('Correctness preflight and benchmark commands passed. Medians within this run only;',
      'do not interpret cross-day runner differences as regressions.', '',
      '| Case | ns/op | B/op | allocs/op | queries/op |', '| --- | ---: | ---: | ---: | ---: |');
    for (const [name, values] of Object.entries(combined)) {
      const cells = ['ns/op', 'B/op', 'allocs/op', 'queries/op'].map(key => key in values ? values[key].toFixed(2) : '—');
      lines.push(`| \`${name}\` | ${cells.join(' | ')} |`);
    }
    writeJSON(join(root, 'benchmark-medians.json'), combined);
  } else if (experiment === 'k6' || experiment.startsWith('k6-')) {
    const profiles = experiment === 'k6' ? ['read', 'mixed'] : [experiment.slice(3)];
    for (const profile of profiles) {
      const rows = loadRows(join(root, 'ci-' + profile));
      lines.push('', `### k6 ${profile}`, '', 'HTTP/business checks, SQL verification and fixture cleanup passed.', '',
        '| Metric | p50 ms | p95 ms | p99 ms |', '| --- | ---: | ---: | ---: |');
      const warnings = [];
      for (const [name, values] of rows) {
        // Inactive submetrics can be exported as zeros; not real latency.
        if (Object.values(values).every(value => value === 0)) continue;
        lines.push(`| \`${name}\` | ${values.med.toFixed(2)} | ${values['p(95)'].toFixed(2)} | ${values['p(99)'].toFixed(2)} |`);
        if (values['p(95)'] >= 3000) warnings.push(name);
      }
      lines.push('', warnings.length ? '**Latency advisory: p95 ≥ 3 seconds for ' + warnings.map(n => `\`${n}\``).join(', ') + '.**'
        : 'No observed p95 reached the advisory 3-second reference.',
      'Login measures the small VU startup burst; teardown_login is separate. Neither is a sustained authentication capacity test.',
      'Unobserved/zero-only endpoint submetrics are omitted. Raw summary retains throughput, errors and all checks.');
    }
  } else if (experiment === 'controlled') {
    const directory = join(root, 'ci-controlled');
    for (const side of ['baseline', 'candidate']) benchmarkRows(join(directory, side + '.txt'), union(expectedCases('calendar'), expectedCases('transaction')));
    const comparison = readFileSync(join(root, 'comparison.txt'), 'utf8').trim();
    if (!comparison) throw new Error('missing benchstat comparison');
    lines.push('Schema/harness preflight, semantic equivalence and all measured invocations passed.',
      'Timing differences are advisory; inspect variance and raw samples before conclusions.', '', '```text', comparison, '```');
  } else throw new Error('invalid report experiment');
  lines.push('', 'Artifacts retain raw samples, environment metadata and available fixture/verification evidence.', '');
  return lines.join('\n');
}

const appendSummary = text => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text); };
export function main(args = process.argv.slice(2)) {
  const [command, ...rest] = args;
  const optionNames = command === 'plan' ? ['history'] : command === 'report' ? ['experiment', 'status', 'candidate', 'baseline'] : [];
  if (!optionNames.length) throw new Error('expected plan or report command');
  const { values } = parseArgs({ args: rest, options: Object.fromEntries(optionNames.map(name => [name, { type: 'string' }])) });
  for (const name of optionNames.filter(name => name !== 'baseline')) if (!values[name]) throw new Error(`--${name} required`);
  const root = '.local/performance';
  mkdirSync(root, { recursive: true });
  let summary;
  if (command === 'plan') {
    const event = readJSON(process.env.GITHUB_EVENT_PATH);
    const history = readJSON(values.history).workflow_runs;
    const result = plan(event, process.env.GITHUB_SHA, history, process.env.GITHUB_RUN_ID);
    writeJSON(join(root, 'schedule-plan.json'), result);
    appendFileSync(process.env.GITHUB_OUTPUT, ['suite', 'candidate', 'baseline', 'tag', 'previousBaseline', 'schemaReset'].map(key => `${key}=${result[key]}\n`).join('')
      + `run=${result.run}\nmatrix=${JSON.stringify({ experiment: result.experiments })}\n`);
    summary = `## Performance schedule: ${result.suite}\n\n${result.reason}.\n\nCandidate: \`${result.candidate}\`\n\nBaseline: \`${result.baseline}\`\n`;
    if (result.schemaReset) summary += '\nPrevious baseline: ' + result.previousBaseline + '. No cross-schema timing comparison.\n';
  } else {
    if (!['benchmark', 'k6', 'k6-smoke', 'k6-read', 'k6-mixed', 'controlled'].includes(values.experiment)) throw new Error('invalid report experiment');
    summary = report(values.experiment, values.status, root, values.candidate, values.baseline ?? '');
    writeFileSync(join(root, 'report.md'), summary);
  }
  appendSummary(summary + '\n');
  console.log(summary);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    const message = `Performance evidence/planning error: ${error.message}. No valid comparison published.`;
    console.error(message);
    appendSummary('\n**' + message + '**\n');
    process.exitCode = 1;
  }
}
