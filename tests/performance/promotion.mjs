import { appendFileSync } from 'node:fs';
import { benchmarkSamples, expectedCases, loadRows, median } from './ci.mjs';
import { thresholds } from './k6/thresholds.mjs';

const families = ['calendar', 'transaction'];
const matrix = new Set(families.flatMap(name => [...expectedCases(name)]));
const samples = side => benchmarkSamples(`controlled/ci-controlled/${side}.txt`, matrix);
const baseline = samples('baseline');
const candidate = samples('candidate');
let eligible = true;
let improved = false;
const lines = [`## Baseline decision for ${process.env.CANDIDATE} against ${process.env.BASELINE}`, '',
  '| Case | Median ratio | Pairs within 1.10 |', '|---|---:|---:|'];
for (const family of families) {
  const scores = [];
  for (const name of expectedCases(family)) {
    const ratios = candidate.get(name).get('ns/op').map((value, i) => value / baseline.get(name).get('ns/op')[i]);
    if (!ratios.every(value => Number.isFinite(value) && value > 0)) throw Error('Invalid timing for ' + name);
    const score = median(ratios);
    const within = ratios.filter(value => value <= 1.10).length;
    scores.push(score);
    eligible &&= score <= 1.05 && within >= 5;
    lines.push(`| ${name} | ${score.toFixed(4)} | ${within}/6 |`);
  }
  const mean = Math.exp(scores.reduce((sum, score) => sum + Math.log(score), 0) / scores.length);
  improved ||= mean <= 0.95 + Number.EPSILON;
  eligible &&= mean <= 1 + Number.EPSILON;
  lines.push(`| **${family} geometric mean** | ${mean.toFixed(4)} | |`);
}
eligible &&= improved;
for (const profile of ['read', 'mixed']) {
  const rows = new Map(loadRows('k6/ci-' + profile));
  for (const [name, rules] of Object.entries(thresholds(profile, []))) {
    if (!name.startsWith('http_req_duration') || !rules.length) continue;
    const p95 = rows.get(name)?.['p(95)'];
    eligible &&= p95 > 0 && p95 < 3000;
    lines.push(`- ${profile} ${name}: ${p95 ?? 'missing'} ms`);
  }
}
lines.push('', eligible ? 'Eligible for promotion.' : 'Keep baseline: acceptance criteria were not met.');
appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
appendFileSync(process.env.GITHUB_OUTPUT, `eligible=${eligible}\n`);
