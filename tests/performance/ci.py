#!/usr/bin/env python3
"""Plan scheduled runs and summarize evidence; never update a benchmark baseline."""
import argparse
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys

NIGHTLY = '17 20 * * 0-5'
WEEKLY = '47 20 * * 6'
SHA = re.compile(r'^[0-9a-f]{40}$')


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def relevant(path):
    if path.endswith('.md'):
        return False
    return (path.startswith(('apps/api/', 'tests/performance/', 'scripts/', '.github/actions/'))
            or path in ('Makefile', '.github/workflows/ci.yml')
            or path.startswith('.github/workflows/performance'))


def plan(event, candidate, runs, current_id):
    if not SHA.fullmatch(candidate) or git('rev-parse', candidate + '^{commit}') != candidate:
        raise ValueError('candidate must be an existing full commit SHA')
    manual = 'schedule' not in event
    if manual:
        suite = event.get('inputs', {}).get('suite', 'nightly')
    else:
        suite = {NIGHTLY: 'nightly', WEEKLY: 'weekly'}[event['schedule']]
    if suite not in ('nightly', 'weekly'):
        raise ValueError('invalid suite')
    baseline = json.loads(Path('tests/performance/controlled-baseline.json').read_text())
    if baseline.get('version') != 1 or not SHA.fullmatch(baseline.get('revision', '')):
        raise ValueError('invalid reviewed controlled baseline')
    # Separate nightly and weekly histories; a nightly success must not suppress
    # the weekly comparison. Missing/expired history conservatively runs again.
    previous = next((r['head_sha'] for r in runs if
                     str(r['id']) != str(current_id) and r['event'] == 'schedule'
                     and r['conclusion'] == 'success'
                     and r['display_title'] == f'Performance scheduled {suite}'
                     and SHA.fullmatch(r.get('head_sha', ''))), None)
    reason, changed, execute = 'no successful scheduled history', [], True
    if manual:
        reason = 'manual run explicitly requested'
    elif previous:
        try:
            changed = [p for p in git('diff', '--name-only', '--no-renames', previous, candidate).splitlines() if relevant(p)]
            execute = bool(changed)
            reason = 'relevant changes since last successful suite' if execute else 'no relevant changes since last successful suite'
        except subprocess.CalledProcessError:
            reason = 'previous revision unavailable; run conservatively'
    return dict(suite=suite, candidate=candidate, baseline=baseline['revision'], previous=previous,
                run=execute, reason=reason, changed=changed,
                experiments=['benchmark', 'k6'] if suite == 'nightly' else ['controlled', 'k6'])


def finite(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError('invalid measurement')
    return value


def expected_cases(family):
    if family == 'legacy':
        return {f'BenchmarkDayReportRange/tasks_{n}/days_{d}/legacy_{legacy}'
                for n in (0, 150, 1000) for d in (1, 7, 42, 93) for legacy in ('true', 'false')}
    if family == 'calendar':
        return {f'BenchmarkCalendarPerformance/tasks_{n}/{state}/days_{d}'
                for n in (150, 1000) for state in ('settled', 'unsettled') for d in (1, 7, 42, 93)}
    if family == 'transaction':
        return {f'BenchmarkTransactionalPerformance/tasks_{n}/{state}/{scenario}'
                for n in (150, 1000) for state in ('settled', 'unsettled')
                for scenario in ('calendar_1', 'calendar_7', 'calendar_42', 'calendar_93', 'week', 'month')}
    raise ValueError('unknown benchmark family')


def benchmark_rows(path, expected=None):
    samples = {}
    for line in path.read_text().splitlines():
        if not re.match(r'^Benchmark\S+\s+\d+\s+', line):
            continue
        fields = line.split()
        if len(fields) < 4 or (len(fields) - 2) % 2:
            raise ValueError(f'malformed benchmark sample in {path}')
        name = re.sub(r'-[0-9]+$', '', fields[0])
        if expected is not None and int(fields[1]) != 3:
            raise ValueError(f'unexpected measured iteration count in {path}')
        metrics = samples.setdefault(name, {})
        for i in range(2, len(fields), 2):
            metrics.setdefault(fields[i+1], []).append(finite(float(fields[i])))
    if not samples:
        raise ValueError(f'no benchmark samples in {path}')
    if expected is not None:
        if set(samples) != expected:
            raise ValueError(f'incomplete or unexpected benchmark matrix in {path}')
        for metrics in samples.values():
            if not {'ns/op', 'B/op', 'allocs/op'} <= metrics.keys() or any(len(values) != 6 for values in metrics.values()):
                raise ValueError(f'incomplete six-sample benchmark evidence in {path}')
    return {name: {unit: statistics.median(values) for unit, values in metrics.items()}
            for name, metrics in samples.items()}


def load_rows(directory):
    if not (directory / 'PASSED').is_file() or not (directory / 'verification.json').is_file():
        raise ValueError(f'missing load correctness/cleanup evidence: {directory}')
    metrics = json.loads((directory / 'summary.json').read_text())['metrics']
    rows = []
    for key, raw in sorted(metrics.items()):
        if key == 'http_req_duration{phase:workload}' or key.startswith('http_req_duration{name:'):
            values = raw.get('values', raw)  # k6 legacy export and nested summary format
            row = {stat: finite(values[stat]) for stat in ('med', 'p(95)', 'p(99)')}
            rows.append((key, row))
    if not any(key == 'http_req_duration{phase:workload}' for key, _ in rows):
        raise ValueError('missing workload latency observations')
    return rows


def report(experiment, status, root, candidate, baseline):
    lines = [f'## Performance: {experiment}', '', f'Candidate: `{candidate}`',
             f'Workflow job status: **{status}**', '',
             'Shared-runner timings are advisory, not production SLOs or capacity measurements.', '']
    if experiment == 'controlled':
        lines += [f'Reviewed baseline: `{baseline}`', '']
    if status != 'success':
        return '\n'.join(lines + ['**Incomplete/failed run — no valid performance conclusion.**',
                                 'Inspect retained logs for infrastructure, schema/harness incompatibility, semantic mismatch or correctness/cleanup failure.', ''])
    if experiment == 'benchmark':
        combined = {}
        for label in ('ci-benchmark', 'ci-transaction'):
            expected = expected_cases('transaction') if label == 'ci-transaction' else expected_cases('legacy') | expected_cases('calendar')
            combined.update(benchmark_rows(root / label / 'benchmarks.txt', expected))
        lines += ['Correctness preflight and benchmark commands passed. Medians within this run only;',
                  'do not interpret cross-day runner differences as regressions.', '',
                  '| Case | ns/op | B/op | allocs/op | queries/op |', '| --- | ---: | ---: | ---: | ---: |']
        for name, values in combined.items():
            cells = [f'{values[key]:.2f}' if key in values else '—' for key in ('ns/op', 'B/op', 'allocs/op', 'queries/op')]
            lines.append('| `' + name + '` | ' + ' | '.join(cells) + ' |')
        (root / 'benchmark-medians.json').write_text(json.dumps(combined, indent=2) + '\n')
    elif experiment == 'k6' or experiment.startswith('k6-'):
        profiles = ('read', 'mixed') if experiment == 'k6' else (experiment.removeprefix('k6-'),)
        for profile in profiles:
            rows = load_rows(root / ('ci-' + profile))
            lines += ['', f'### k6 {profile}', '', 'HTTP/business checks, SQL verification and fixture cleanup passed.', '',
                      '| Metric | p50 ms | p95 ms | p99 ms |', '| --- | ---: | ---: | ---: |']
            warnings = []
            for name, values in rows:
                # Inactive submetrics can be exported as zeros; not real latency.
                if all(v == 0 for v in values.values()):
                    continue
                lines.append(f'| `{name}` | {values["med"]:.2f} | {values["p(95)"]:.2f} | {values["p(99)"]:.2f} |')
                if values['p(95)'] >= 3000:
                    warnings.append(name)
            lines += ['', '**Latency advisory: p95 ≥ 3 seconds for ' + ', '.join(f'`{n}`' for n in warnings) + '.**' if warnings else 'No observed p95 reached the advisory 3-second reference.',
                      'Unobserved/zero-only endpoint submetrics are omitted. Raw summary retains throughput, errors and all checks.']
    elif experiment == 'controlled':
        directory = root / 'ci-controlled'
        for side in ('baseline', 'candidate'):
            benchmark_rows(directory / (side + '.txt'), expected_cases('calendar') | expected_cases('transaction'))
        comparison = (root / 'comparison.txt').read_text().strip()
        if not comparison:
            raise ValueError('missing benchstat comparison')
        lines += ['Schema/harness preflight, semantic equivalence and all measured invocations passed.',
                  'Timing differences are advisory; inspect variance and raw samples before conclusions.',
                  '', '```text', comparison, '```']
    else:
        raise ValueError('invalid report experiment')
    lines += ['', 'Artifacts retain raw samples, environment metadata and available fixture/verification evidence.', '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('plan')
    p.add_argument('--history', type=Path, required=True)
    p = sub.add_parser('report')
    p.add_argument('--experiment', choices=['benchmark', 'k6', 'k6-smoke', 'k6-read', 'k6-mixed', 'controlled'], required=True)
    p.add_argument('--status', required=True)
    p.add_argument('--candidate', required=True)
    p.add_argument('--baseline', default='')
    args = parser.parse_args()
    root = Path('.local/performance')
    root.mkdir(parents=True, exist_ok=True)
    if args.command == 'plan':
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
        history = json.loads(args.history.read_text())['workflow_runs']
        result = plan(event, os.environ['GITHUB_SHA'], history, os.environ['GITHUB_RUN_ID'])
        (root / 'schedule-plan.json').write_text(json.dumps(result, indent=2) + '\n')
        with open(os.environ['GITHUB_OUTPUT'], 'a') as out:
            for key in ('suite', 'candidate', 'baseline'):
                out.write(f'{key}={result[key]}\n')
            out.write(f'run={str(result["run"]).lower()}\n')
            out.write('matrix=' + json.dumps({'experiment': result['experiments']}) + '\n')
        summary = f'## Performance schedule: {result["suite"]}\n\n{result["reason"]}.\n\nCandidate: `{result["candidate"]}`\n\nBaseline: `{result["baseline"]}`\n'
    else:
        summary = report(args.experiment, args.status, root, args.candidate, args.baseline)
        (root / 'report.md').write_text(summary)
    with open(os.environ.get('GITHUB_STEP_SUMMARY', os.devnull), 'a') as out:
        out.write(summary + '\n')
    print(summary)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        message = f'Performance evidence/planning error: {error}. No valid comparison published.'
        print(message, file=sys.stderr)
        with open(os.environ.get('GITHUB_STEP_SUMMARY', os.devnull), 'a') as out:
            out.write('\n**' + message + '**\n')
        sys.exit(1)
