import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('perf_ci', Path(__file__).with_name('ci.py'))
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


class PlanningTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        old = Path.cwd()
        os.chdir(self.tmp.name)
        self.addCleanup(os.chdir, old)
        self.git('init', '-q')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.git('config', 'user.name', 'Fixture')
        self.base = self.commit('apps/api/service.go', 'original')
        self.commit('tests/performance/controlled-baseline.json', json.dumps({'version': 1, 'revision': self.base}))
        self.start = self.git('rev-parse', 'HEAD')

    def git(self, *args):
        return subprocess.check_output(['git', *args], text=True).strip()

    def commit(self, name, content):
        p = Path(name)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content)
        self.git('add', '.')
        self.git('commit', '-qm', 'fixture')
        return self.git('rev-parse', 'HEAD')

    def history(self, suite='nightly', **overrides):
        return dict(id=1, event='schedule', conclusion='success', head_sha=self.start,
                    display_title=f'Performance scheduled {suite}', **overrides)

    def test_docs_skip_and_backend_runs(self):
        docs = self.commit('apps/api/README.md', 'docs')
        self.assertFalse(ci.plan({'schedule': ci.NIGHTLY}, docs, [self.history()], '2')['run'])
        changed = self.commit('apps/api/service.go', 'changed')
        plan = ci.plan({'schedule': ci.NIGHTLY}, changed, [self.history()], '2')
        self.assertTrue(plan['run'])
        self.assertEqual(plan['changed'], ['apps/api/service.go'])
        self.assertEqual(plan['experiments'], ['benchmark', 'k6'])

    def test_weekly_history_is_independent_and_no_duplicate_benchmark(self):
        p = ci.plan({'schedule': ci.WEEKLY}, self.start, [self.history()], '2')
        self.assertTrue(p['run'])
        self.assertEqual(p['experiments'], ['controlled', 'k6'])
        self.assertFalse(ci.plan({'schedule': ci.WEEKLY}, self.start, [self.history('weekly')], '2')['run'])

    def test_failed_and_manual_runs_do_not_advance_scheduled_history(self):
        for field, value in [('event', 'workflow_dispatch'), ('conclusion', 'failure')]:
            h = self.history()
            h[field] = value
            self.assertTrue(ci.plan({'schedule': ci.NIGHTLY}, self.start, [h], '2')['run'])
        self.assertTrue(ci.plan({'inputs': {'suite': 'weekly'}}, self.start, [self.history('weekly')], '2')['run'])

    def test_changed_dependency_harness_and_baseline_are_relevant(self):
        for path in ['apps/api/go.mod', 'apps/api/internal/database/migrations/001.sql',
                     'tests/performance/controlled-baseline.json', '.github/workflows/performance-scheduled.yml',
                     'scripts/testIntegration.sh', 'Makefile']:
            self.assertTrue(ci.relevant(path), path)
        for path in ['apps/web/app/page.tsx', 'tests/performance/README.md', 'docs/features.md']:
            self.assertFalse(ci.relevant(path), path)

    def test_deleted_backend_file_is_relevant(self):
        self.git('rm', 'apps/api/service.go')
        self.git('commit', '-qm', 'remove')
        self.assertTrue(ci.plan({'schedule': ci.NIGHTLY}, self.git('rev-parse', 'HEAD'), [self.history()], '2')['run'])

    def test_invalid_candidate_or_baseline_rejected(self):
        with self.assertRaises(ValueError):
            ci.plan({'schedule': ci.NIGHTLY}, 'main', [], '2')
        Path('tests/performance/controlled-baseline.json').write_text('{"version":1,"revision":"main"}')
        with self.assertRaises(ValueError):
            ci.plan({'schedule': ci.NIGHTLY}, self.start, [], '2')


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def load_fixture(self, profile='read', p95=4000):
        folder = self.root / ('ci-' + profile)
        folder.mkdir()
        (folder / 'PASSED').write_text('PASSED')
        (folder / 'verification.json').write_text('{"correctness":"passed"}')
        summary = {'metrics': {
            'http_req_duration{phase:workload}': {'med': 100, 'p(95)': p95, 'p(99)': p95+1},
            'http_req_duration{name:create_task}': {'med': 0, 'p(95)': 0, 'p(99)': 0},
        }}
        (folder / 'summary.json').write_text(json.dumps(summary))
        return folder

    def test_slow_load_is_advisory_not_failure(self):
        self.load_fixture('read')
        self.load_fixture('mixed')
        text = ci.report('k6', 'success', self.root, 'a'*40, '')
        self.assertIn('Latency advisory', text)
        self.assertNotIn('create_task', text)
        self.assertIn('SQL verification', text)

    def test_missing_or_invalid_evidence_rejected(self):
        folder = self.load_fixture()
        with self.assertRaises(ValueError):
            ci.report('k6', 'success', self.root, 'a'*40, '')
        (folder / 'PASSED').unlink()
        with self.assertRaises(ValueError):
            ci.load_rows(folder)

    def test_failed_run_never_reports_partial_samples_as_success(self):
        text = ci.report('k6', 'failure', self.root, 'a'*40, '')
        self.assertIn('no valid performance conclusion', text)
        self.assertNotIn('checks, SQL verification and fixture cleanup passed', text)

    def test_invalid_latency_rejected(self):
        self.load_fixture(p95=float('nan'))
        with self.assertRaises(ValueError):
            ci.load_rows(self.root / 'ci-read')

    def test_benchmark_requires_samples_and_reports_medians(self):
        p = self.root / 'benchmarks.txt'
        p.write_text('BenchmarkCase-2 3 10 ns/op 20 B/op\nBenchmarkCase-2 3 30 ns/op 40 B/op\n')
        self.assertEqual(ci.benchmark_rows(p)['BenchmarkCase']['ns/op'], 20)
        p.write_text('PASS\n')
        with self.assertRaises(ValueError):
            ci.benchmark_rows(p)

    def test_missing_benchmark_case_or_repetition_cannot_pass(self):
        p = self.root / 'benchmarks.txt'
        row = 'BenchmarkCase-2 3 10 ns/op 20 B/op 2 allocs/op\n'
        p.write_text(row * 6)
        self.assertEqual(ci.benchmark_rows(p, {'BenchmarkCase'})['BenchmarkCase']['ns/op'], 10)
        with self.assertRaises(ValueError):
            ci.benchmark_rows(p, {'BenchmarkCase', 'BenchmarkMissing'})
        p.write_text(row * 5)
        with self.assertRaises(ValueError):
            ci.benchmark_rows(p, {'BenchmarkCase'})
        p.write_text(row.replace(' 3 ', ' 1 ') * 6)
        with self.assertRaises(ValueError):
            ci.benchmark_rows(p, {'BenchmarkCase'})

    def test_controlled_does_not_invent_missing_comparison(self):
        with self.assertRaises(FileNotFoundError):
            ci.report('controlled', 'success', self.root, 'a'*40, 'b'*40)


if __name__ == '__main__':
    unittest.main()
