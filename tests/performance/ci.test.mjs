import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { thresholds } from './k6/thresholds.mjs';
import { benchmarkRows, expectedCases, loadRows, NIGHTLY, plan, relevant, report, WEEKLY } from './ci.mjs';

test('evaluation retries resolve immutable artifacts from each effective measurement job', () => {
  const job = (experiment, run_attempt, conclusion) => ({ name: `measure (${experiment})`, run_attempt, conclusion });
  const pages = [{ jobs: [job('controlled', 1, 'success'), job('k6', 1, 'failure')] },
    { jobs: [job('k6', 2, 'success'), job('controlled', 4, 'failure')] }];
  const resolve = attempt => spawnSync('jq', ['-er', '--argjson', 'attempt', String(attempt), '-f',
    fileURLToPath(new URL('./measurement-attempts.jq', import.meta.url))], { input: JSON.stringify(pages), encoding: 'utf8' });
  const retry = resolve(3);
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(retry.stdout.trim(), 'controlled=1\nk6=2');
  assert.notEqual(resolve(4).status, 0);
  pages[0].jobs.shift();
  assert.notEqual(resolve(3).status, 0);
});

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'todocal-perf-ci-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('promotion requires a family improvement and complete passing HTTP evidence', t => {
  const root = temporary(t);
  const controlled = join(root, 'controlled/ci-controlled');
  mkdirSync(controlled, { recursive: true });
  const writeSamples = (side, duration) => {
    const rows = ['calendar', 'transaction'].flatMap(family => [...expectedCases(family)].map(name =>
      (`${name} 3 ${duration} ns/op 1 B/op 1 allocs/op\n`).repeat(6)));
    writeFileSync(join(controlled, side + '.txt'), rows.join(''));
  };
  for (const profile of ['read', 'mixed']) {
    const dir = join(root, 'k6/ci-' + profile);
    mkdirSync(dir, { recursive: true });
    for (const marker of ['PASSED', 'verification.json']) writeFileSync(join(dir, marker), '{}');
    const metrics = Object.fromEntries(Object.keys(thresholds(profile, [])).filter(key => key.startsWith('http_req_duration'))
      .map(key => [key, { med: 10, 'p(95)': 20, 'p(99)': 30 }]));
    writeFileSync(join(dir, 'summary.json'), JSON.stringify({ metrics }));
  }
  const decide = (reset = false) => {
    const output = join(root, 'output');
    writeFileSync(output, '');
    execFileSync(process.execPath, [fileURLToPath(new URL('./promotion.mjs', import.meta.url))], {
      stdio: 'pipe',
      cwd: root, env: { ...process.env, SCHEMA_RESET: String(reset), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(root, 'summary') },
    });
    return readFileSync(output, 'utf8').trim();
  };
  writeSamples('baseline', 100);
  writeSamples('candidate', 100);
  assert.equal(decide(), 'eligible=false');
  assert.equal(decide(true), 'eligible=true');
  writeSamples('candidate', 120);
  assert.equal(decide(true), 'eligible=true');
  assert.match(readFileSync(join(root, 'summary'), 'utf8'), /SCHEMA RESET[\s\S]*Relative regression advisory/);
  const advisory = JSON.parse(readFileSync(join(root, 'ratios.json')));
  assert.ok(advisory.reset && advisory.overBudget.length > 0);
  assert.equal(decide(), 'eligible=false');
  const mixed = join(root, 'k6/ci-mixed/summary.json');
  const slow = JSON.parse(readFileSync(mixed));
  slow.metrics['http_req_duration{phase:workload}']['p(95)'] = 3000;
  writeFileSync(mixed, JSON.stringify(slow));
  assert.throws(() => decide(true), /k6 latency gates/);
  slow.metrics['http_req_duration{phase:workload}']['p(95)'] = 20;
  writeFileSync(mixed, JSON.stringify(slow));
  writeSamples('candidate', 94);
  assert.equal(decide(), 'eligible=true');
  const path = mixed;
  const summary = JSON.parse(readFileSync(path));
  delete summary.metrics['http_req_duration{name:create_task}'];
  writeFileSync(path, JSON.stringify(summary));
  assert.equal(decide(), 'eligible=false');
  assert.throws(() => decide(true), /k6/);
});
function fixture(t) {
  const root = temporary(t);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Fixture');
  const commit = (name, content) => {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    git('add', '.'); git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  commit('apps/api/internal/database/migrate.go', 'runner');
  commit('apps/api/internal/database/migrations/001.sql', 'initial');
  const base = commit('apps/api/service.go', 'original');
  const start = commit('tests/performance/controlled-baseline.json', JSON.stringify({ version: 1, revision: base }));
  const history = (suite = 'nightly', overrides = {}) => ({ id: 1, event: 'schedule', conclusion: 'success', head_sha: start,
    display_title: `Performance scheduled ${suite}`, ...overrides });
  const makePlan = (event, candidate = start, runs = [history()]) => plan(event, candidate, runs, '2', root);
  return { root, git, commit, base, start, history, makePlan };
}
test('a reviewed reset supersedes the old tag until a post-reset promotion', t => {
  const f = fixture(t);
  f.git('tag', 'perf-baseline', f.start);
  const reviewed = f.commit('apps/api/service.go', 'new schema');
  const reset = f.commit('tests/performance/controlled-baseline.json', JSON.stringify({ version: 1, revision: reviewed }));
  const planned = f.makePlan({ schedule: WEEKLY }, reset);
  assert.equal(planned.baseline, reviewed);
  assert.equal(planned.tag, f.start);
  f.git('tag', '-f', 'perf-baseline', reset);
  assert.equal(f.makePlan({ schedule: WEEKLY }, reset).baseline, reset);
});

test('weekly resets to the latest schema commit and resumes ordinary comparisons after tagging', t => {
  const f = fixture(t);
  f.git('tag', 'perf-baseline', f.start);
  f.commit('apps/api/internal/database/migrations/002.sql', 'second');
  const schema = f.commit('apps/api/internal/database/migrations/003.sql', 'third');
  const head = f.commit('apps/api/service.go', 'later change');
  const weekly = () => f.makePlan({ schedule: WEEKLY }, head, [f.history('weekly', { head_sha: head })]);
  const p = weekly();
  assert.equal(p.baseline, schema);
  assert.equal(p.previousBaseline, f.start);
  assert.equal(p.schemaReset, true);
  assert.equal(p.run, true);
  assert.equal(f.makePlan({ schedule: NIGHTLY }, head).baseline, f.start);
  assert.equal(f.makePlan({ inputs: { suite: 'weekly', calibrate: 'true' } }, head).schemaReset, false);
  f.git('tag', '-f', 'perf-baseline', schema);
  assert.equal(weekly().schemaReset, false);
  assert.equal(weekly().run, false);
});
test('runner-only change uses the new runner revision even with no existing tag', t => {
  const f = fixture(t);
  const head = f.commit('apps/api/internal/database/migrate.go', 'new runner');
  const p = f.makePlan({ schedule: WEEKLY }, head);
  assert.equal(p.baseline, head);
  assert.equal(p.previousBaseline, f.base);
  assert.equal(p.schemaReset, true);
});

test('tag writes permit forward promotion and reject rollback and stale leases', t => {
  const f = fixture(t);
  const remote = temporary(t);
  f.git('init', '--bare', remote);
  f.git('remote', 'add', 'origin', remote);
  const next = f.commit('apps/api/service.go', 'faster');
  const promote = (candidate, tag) => spawnSync('bash', [fileURLToPath(new URL('./promote-tag.sh', import.meta.url))], {
    cwd: f.root, env: { ...process.env, BASELINE: f.base, EXPECTED_TAG: tag, CANDIDATE: candidate,
      GITHUB_STEP_SUMMARY: join(f.root, 'summary') },
  }).status;
  assert.equal(promote(f.start, ''), 0);
  assert.equal(promote(next, f.start), 0);
  assert.equal(promote(f.start, next), 0);
  assert.equal(f.git('--git-dir', remote, 'rev-parse', 'refs/tags/perf-baseline'), next);
  const latest = f.commit('apps/api/service.go', 'faster again');
  assert.notEqual(promote(latest, f.start), 0);
  assert.equal(f.git('--git-dir', remote, 'rev-parse', 'refs/tags/perf-baseline'), next);
});

test('schema reset pushes the measured schema commit, never the later candidate', t => {
  const f = fixture(t);
  const remote = temporary(t);
  f.git('init', '--bare', remote);
  f.git('remote', 'add', 'origin', remote);
  const schema = f.commit('apps/api/internal/database/migrations/002.sql', 'second');
  const head = f.commit('apps/api/service.go', 'later change');
  const output = join(f.root, 'output');
  const advance = () => spawnSync('bash', [fileURLToPath(new URL('./promote-tag.sh', import.meta.url))], {
    cwd: f.root, env: { ...process.env, SCHEMA_RESET: 'true', PREVIOUS_BASELINE: f.base, BASELINE: schema,
      EXPECTED_TAG: '', CANDIDATE: head, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: join(f.root, 'summary') },
  }).status;
  assert.equal(advance(), 0);
  assert.equal(f.git('--git-dir', remote, 'rev-parse', 'refs/tags/perf-baseline'), schema);
  assert.equal(readFileSync(output, 'utf8'), 'updated=true\n');
  f.git('--git-dir', remote, 'update-ref', 'refs/tags/perf-baseline', f.start);
  assert.notEqual(advance(), 0);
  assert.equal(readFileSync(output, 'utf8'), 'updated=true\n');
});

function loadFixture(root, profile = 'read', p95 = 4000) {
  const folder = join(root, 'ci-' + profile);
  mkdirSync(folder);
  writeFileSync(join(folder, 'PASSED'), 'PASSED');
  writeFileSync(join(folder, 'verification.json'), '{"correctness":"passed"}');
  writeFileSync(join(folder, 'summary.json'), JSON.stringify({ metrics: {
    'http_req_duration{phase:workload}': { med: 100, 'p(95)': p95, 'p(99)': typeof p95 === 'number' ? p95 + 1 : p95 },
    'http_req_duration{name:create_task}': { med: 0, 'p(95)': 0, 'p(99)': 0 },
  } }));
  return folder;
}

test('docs skip and backend changes run', t => {
  const f = fixture(t);
  assert.equal(f.makePlan({ schedule: NIGHTLY }, f.commit('apps/api/README.md', 'docs')).run, false);
  const p = f.makePlan({ schedule: NIGHTLY }, f.commit('apps/api/service.go', 'changed'));
  assert.equal(p.run, true);
  assert.deepEqual(p.changed, ['apps/api/service.go']);
  assert.deepEqual(p.experiments, ['benchmark', 'k6']);
});
test('weekly history is independent and does not duplicate benchmarks', t => {
  const f = fixture(t);
  const p = f.makePlan({ schedule: WEEKLY });
  assert.equal(p.run, true);
  assert.deepEqual(p.experiments, ['controlled', 'k6']);
  assert.equal(f.makePlan({ schedule: WEEKLY }, f.start, [f.history('weekly')]).run, false);
});
test('failed/manual runs do not advance history; manual suites force a run', t => {
  const f = fixture(t);
  for (const overrides of [{ event: 'workflow_dispatch' }, { conclusion: 'failure' }]) {
    assert.equal(f.makePlan({ schedule: NIGHTLY }, f.start, [f.history('nightly', overrides)]).run, true);
  }
  assert.equal(f.makePlan({ inputs: { suite: 'weekly' } }, f.start, [f.history('weekly')]).run, true);
});
test('dependency, migration, harness and baseline changes are relevant', () => {
  for (const path of ['apps/api/go.mod', 'apps/api/internal/database/migrations/001.sql',
    'tests/performance/controlled-baseline.json', '.github/workflows/performance-scheduled.yml', 'scripts/testIntegration.sh', 'Makefile']) {
    assert.equal(relevant(path), true, path);
  }
  for (const path of ['apps/web/app/page.tsx', 'tests/performance/README.md', 'docs/features.md']) assert.equal(relevant(path), false, path);
});
test('deleted backend files are relevant', t => {
  const f = fixture(t);
  f.git('rm', 'apps/api/service.go'); f.git('commit', '-qm', 'remove');
  assert.equal(f.makePlan({ schedule: NIGHTLY }, f.git('rev-parse', 'HEAD')).run, true);
});
test('invalid candidate or baseline is rejected', t => {
  const f = fixture(t);
  for (const candidate of ['main', f.start + '\n']) assert.throws(() => f.makePlan({ schedule: NIGHTLY }, candidate), /full commit SHA/);
  writeFileSync(join(f.root, 'tests/performance/controlled-baseline.json'), '{"version":1,"revision":"main"}');
  assert.throws(() => f.makePlan({ schedule: NIGHTLY }), /invalid reviewed/);
});
test('slow load is advisory, with inactive endpoints omitted', t => {
  const root = temporary(t);
  loadFixture(root, 'read'); loadFixture(root, 'mixed');
  const text = report('k6', 'success', root, 'a'.repeat(40), '');
  assert.match(text, /Latency advisory/);
  assert.doesNotMatch(text, /create_task/);
  assert.match(text, /SQL verification/);
});
test('missing load evidence is rejected', t => {
  const root = temporary(t);
  const folder = loadFixture(root);
  assert.throws(() => report('k6', 'success', root, 'a'.repeat(40), ''), /missing load/);
  unlinkSync(join(folder, 'PASSED'));
  assert.throws(() => loadRows(folder), /missing load/);
});
test('failed runs never report partial samples as success', t => {
  const text = report('k6', 'failure', temporary(t), 'a'.repeat(40), '');
  assert.match(text, /no valid performance conclusion/);
  assert.doesNotMatch(text, /checks, SQL verification and fixture cleanup passed/);
});
test('invalid latency values fail closed instead of being coerced', t => {
  for (const value of [null, true, '4000', -1]) {
    const root = temporary(t);
    loadFixture(root, 'read', value);
    assert.throws(() => loadRows(join(root, 'ci-read')), /invalid measurement/);
  }
});
test('benchmark requires samples and reports medians', t => {
  const path = join(temporary(t), 'benchmarks.txt');
  writeFileSync(path, 'BenchmarkCase-2 3 10 ns/op 20 B/op\nBenchmarkCase-2 3 30 ns/op 40 B/op\n');
  assert.equal(benchmarkRows(path).BenchmarkCase['ns/op'], 20);
  writeFileSync(path, 'PASS\n');
  assert.throws(() => benchmarkRows(path), /no benchmark samples/);
});
test('missing cases, repetitions or wrong iteration counts cannot pass', t => {
  const path = join(temporary(t), 'benchmarks.txt');
  const row = 'BenchmarkCase-2 3 10 ns/op 20 B/op 2 allocs/op\n';
  writeFileSync(path, row.repeat(6));
  assert.equal(benchmarkRows(path, new Set(['BenchmarkCase'])).BenchmarkCase['ns/op'], 10);
  assert.throws(() => benchmarkRows(path, new Set(['BenchmarkCase', 'BenchmarkMissing'])), /matrix/);
  writeFileSync(path, row.repeat(5));
  assert.throws(() => benchmarkRows(path, new Set(['BenchmarkCase'])), /six-sample/);
  writeFileSync(path, row.replace(' 3 ', ' 1 ').repeat(6));
  assert.throws(() => benchmarkRows(path, new Set(['BenchmarkCase'])), /iteration count/);
});
test('controlled report requires comparison evidence', t => {
  assert.throws(() => report('controlled', 'success', temporary(t), 'a'.repeat(40), 'b'.repeat(40)), /ENOENT/);
});
test('known benchmark matrices cover all families', () => {
  assert.equal(expectedCases('report').size, 12);
  assert.equal(expectedCases('calendar').size, 16);
  assert.equal(expectedCases('transaction').size, 24);
});
test('CLI writes Actions outputs and fails visibly for missing report evidence', t => {
  const f = fixture(t);
  const event = join(f.root, 'event.json');
  const history = join(f.root, 'history.json');
  const output = join(f.root, 'output.txt');
  const summary = join(f.root, 'summary.md');
  writeFileSync(event, JSON.stringify({ schedule: NIGHTLY }));
  writeFileSync(history, JSON.stringify({ workflow_runs: [f.history()] }));
  const cli = fileURLToPath(new URL('./ci.mjs', import.meta.url));
  const env = { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_SHA: f.start, GITHUB_RUN_ID: '2', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary };
  const run = args => spawnSync(process.execPath, [cli, ...args], { cwd: f.root, env, encoding: 'utf8' });
  assert.equal(run(['plan', '--history', history]).status, 0);
  assert.match(readFileSync(output, 'utf8'), /run=false\nmatrix=\{"experiment":\["benchmark","k6"\]\}/);
  assert.equal(JSON.parse(readFileSync(join(f.root, '.local/performance/schedule-plan.json'), 'utf8')).candidate, f.start);
  assert.equal(run(['report', '--experiment', 'k6', '--status', 'success', '--candidate', f.start]).status, 1);
  assert.match(readFileSync(summary, 'utf8'), /No valid comparison published/);
  assert.equal(run(['report', '--unknown', 'value']).status, 1);
});

// Reject stale legacy artifacts instead of silently summarizing a mixed matrix.
test('current report matrix rejects old legacy rows', t => {
  const path = join(temporary(t), 'reports.txt');
  const expected = expectedCases('report');
  const samples = [...expected].map(name => `${name}-2 3 10 ns/op 20 B/op 2 allocs/op\n`.repeat(6)).join('');
  writeFileSync(path, samples);
  assert.equal(Object.keys(benchmarkRows(path, expected)).length, 12);
  writeFileSync(path, samples.replaceAll('/days_1-2', '/days_1/legacy_false-2'));
  assert.throws(() => benchmarkRows(path, expected), /matrix/);
  writeFileSync(path, samples + 'BenchmarkDayReportRange/tasks_0/days_1/legacy_true-2 3 10 ns/op 20 B/op 2 allocs/op\n'.repeat(6));
  assert.throws(() => benchmarkRows(path, expected), /matrix/);
});
