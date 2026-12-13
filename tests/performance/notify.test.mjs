import assert from 'node:assert/strict';
import test from 'node:test';
import { failedRun, notify, payload } from './notify.mjs';

const repo = 'Walker-mfj/TodoCal';
const webhook = 'https://hooks.slack.com/services/TTEST/BTEST/LOCALTESTONLY';
const env = { GITHUB_REPOSITORY: repo, GH_TOKEN: 'fake-github-token', SLACK_PERFORMANCE_WEBHOOK_URL: webhook };
const event = (overrides = {}) => ({ action: 'completed', workflow_run: {
  status: 'completed', conclusion: 'failure', id: 123, run_attempt: 2, head_sha: 'a'.repeat(40),
  name: 'Scheduled performance measurements', path: '.github/workflows/performance-scheduled.yml',
  head_repository: { full_name: repo }, head_branch: 'main', event: 'schedule', ...overrides,
} });

test('scheduled and manual failures/timeouts are eligible', () => {
  assert.equal(failedRun(event(), repo).id, 123);
  assert.equal(failedRun(event({ conclusion: 'timed_out', name: 'Manual performance experiments',
    path: '.github/workflows/performance.yml', event: 'workflow_dispatch' }), repo).run_attempt, 2);
});
test('success, skips, cancellations and unrelated/untrusted events do not send', async () => {
  for (const patch of [{ conclusion: 'success' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' },
    { status: 'in_progress' }, { head_repository: { full_name: 'foreign/fork' } }, { event: 'pull_request' },
    { name: 'CI', path: '.github/workflows/ci.yml' }, { name: undefined, path: undefined },
    { path: '.github/workflows/untrusted.yml' }]) {
    await notify(event(patch), env, () => assert.fail('ineligible event attempted network'));
  }
  assert.equal(failedRun({ ...event(), action: 'requested' }, repo), null);
});
test('invalid identifiers fail closed', () => {
  for (const patch of [{ id: '../1' }, { run_attempt: 0 }, { head_sha: 'main' }]) {
    assert.throws(() => failedRun(event(patch), repo), /metadata/);
  }
  assert.throws(() => failedRun(event(), '../bad/repository'), /metadata/);
});
test('aggregate message uses safe run link and plain text without mentions', () => {
  const p = payload(event({ head_branch: '<!channel> & branch' }).workflow_run, repo,
    [{ name: '<@U123> failed', conclusion: 'failure' }, { name: 'passed', conclusion: 'success' }]);
  assert.equal(p.mrkdwn, false);
  assert.equal(p.blocks[0].text.type, 'plain_text');
  assert.match(p.text, /&lt;!channel&gt;/);
  assert.doesNotMatch(p.text, /passed/);
  assert.equal(p.blocks.find(block => block.type === 'actions').elements[0].url, `https://github.com/${repo}/actions/runs/123/attempts/2`);
  assert.doesNotMatch(JSON.stringify(p), /fake-github-token|LOCALTESTONLY/);
});
test('one Slack POST aggregates failed jobs from the exact source attempt', async () => {
  const calls = [];
  const result = await notify(event(), env, async (url, options) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) return { ok: true, json: async () => ({ jobs: [
      { name: 'measure (controlled)', conclusion: 'failure' }, { name: 'measure (k6)', conclusion: 'timed_out' },
    ] }) };
    return { status: 200, text: async () => 'ok' };
  });
  assert.equal(result, 'Slack failure alert delivered.');
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /runs\/123\/attempts\/2\/jobs/);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer fake-github-token');
  assert.equal(calls[1].url, webhook);
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(calls[1].options.redirect, 'error');
  assert.ok(calls[1].options.signal);
  assert.equal(calls[1].options.headers.Authorization, undefined);
  const message = JSON.parse(calls[1].options.body);
  assert.match(message.text, /measure \(controlled\)[\s\S]*measure \(k6\)/);
});
test('GitHub job lookup failure does not suppress the Slack alert', async () => {
  let count = 0;
  await notify(event(), env, async (url, options) => {
    if (++count === 1) throw new Error('private API details');
    assert.match(JSON.parse(options.body).text, /unavailable/);
    assert.doesNotMatch(options.body, /private API details/);
    return { status: 200, text: async () => 'ok' };
  });
  assert.equal(count, 2);
});
test('missing webhook is visible, never a false successful delivery', async () => {
  await assert.rejects(notify(event(), { ...env, SLACK_PERFORMANCE_WEBHOOK_URL: '' }, () => assert.fail('network')), /Missing SLACK_PERFORMANCE_WEBHOOK_URL/);
});
test('invalid webhook destinations fail without leaking URL', async () => {
  for (const url of ['http://hooks.slack.com/services/T/B/secret', 'https://example.com/private', webhook + '?secret=123', 'invalid-private-token']) {
    await assert.rejects(notify(event(), { ...env, SLACK_PERFORMANCE_WEBHOOK_URL: url }, () => assert.fail('network')),
      error => error.message === 'Invalid Slack webhook configuration');
  }
});
test('Slack rejection, redirect and non-ok response fail without exposing bodies', async () => {
  for (const status of [200, 302, 403, 429, 500]) {
    let count = 0;
    await assert.rejects(notify(event(), { ...env, GH_TOKEN: '' }, async () => {
      count++;
      return { status, text: async () => webhook };
    }), error => error.message === `Slack rejected the alert (HTTP ${status}); inspect webhook configuration`);
    assert.equal(count, 1);
  }
});
test('timeout does not retry or print credential-bearing fetch errors', async () => {
  let count = 0;
  await assert.rejects(notify(event(), { ...env, GH_TOKEN: '' }, async () => {
    count++; throw new Error('fetch failed: ' + webhook);
  }), error => error.message === 'Slack delivery failed or timed out; no automatic retry (delivery may be uncertain)');
  assert.equal(count, 1);
});
test('long job lists stay within Slack section limits', () => {
  const jobs = Array.from({ length: 200 }, () => ({ name: 'x'.repeat(500), conclusion: 'failure', steps: Array.from({ length: 10 }, () => ({ name: 's'.repeat(500), conclusion: 'failure' })) }));
  for (const block of payload(event().workflow_run, repo, jobs).blocks) {
    if (block.type === 'section' && block.text) assert.ok(block.text.text.length <= 3000);
  }
});

test('dynamic scheduled run names still deliver failure alerts', async () => {
  for (const name of ['Performance scheduled nightly', 'Performance scheduled weekly']) {
    let posts = 0;
    const result = await notify(event({ name }), { ...env, GH_TOKEN: '' }, async () => {
      posts++;
      return { status: 200, text: async () => 'ok' };
    });
    assert.equal(result, 'Slack failure alert delivered.');
    assert.equal(posts, 1);
  }
  assert.equal(failedRun(event({ name: 'Scheduled performance measurements', path: '.github/workflows/ci.yml' }), repo), null);
});

test('alert layout separates identity, fields and failing steps', () => {
  const p = payload(event().workflow_run, repo, [{ name: 'experiment', conclusion: 'failure', steps: [
    { name: 'Validate bounded inputs', conclusion: 'failure' }, { name: 'Checkout', conclusion: 'success' },
  ] }]);
  assert.equal(p.blocks[0].type, 'header');
  assert.match(p.blocks[1].elements[0].text, /Run 123 · attempt 2/);
  assert.equal(p.blocks[2].fields.length, 6);
  assert.match(p.blocks[3].text.text, /experiment: Validate bounded inputs/);
  assert.doesNotMatch(p.blocks[3].text.text, /Checkout/);
});

test('schema reset alert links the run and both full revisions', async () => {
  const { notifyReset } = await import('./notify.mjs');
  const config = { ...env, PREVIOUS_BASELINE: 'a'.repeat(40), BASELINE: 'b'.repeat(40), GITHUB_RUN_ID: '123' };
  let sent;
  await notifyReset(config, async (url, options) => {
    assert.equal(String(url), webhook);
    sent = JSON.parse(options.body).text;
    return new Response('ok');
  });
  for (const value of [config.PREVIOUS_BASELINE, config.BASELINE, 'schema', '/actions/runs/123']) assert.ok(sent.includes(value));
  await assert.rejects(notifyReset({ ...config, BASELINE: 'main' }, () => assert.fail()), /metadata/);
});
