import assert from 'node:assert/strict';
import test from 'node:test';
import { thresholds } from './thresholds.mjs';
for (const profile of ['smoke', 'read', 'mixed']) {
  test(`${profile}: advisory removes only timing gates and keeps every submetric`, () => {
    const accounts = [{id: 'one'}, {id: 'two'}];
    const enforced = thresholds(profile, accounts);
    const advisory = thresholds(profile, accounts, 'advisory');
    assert.deepEqual(Object.keys(advisory), Object.keys(enforced));
    for (const [key, value] of Object.entries(advisory)) {
      if (key.startsWith('http_req_duration')) assert.deepEqual(value, []);
      else assert.deepEqual(value, enforced[key]);
    }
    assert.equal(advisory.checks[0], 'rate==1');
    assert.equal(advisory.business_failures[0].threshold, 'rate==0');
    assert.equal(advisory.iterations[0], 'count>0');
    assert.equal(enforced['http_req_duration{phase:workload}'][0].threshold, 'p(95)<3000');
  });
}
test('unknown policy fails closed', () => assert.throws(() => thresholds('read', [], 'ignore')));

async function harness(statuses = []) {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const requests = [];
  const accounts = Array.from({ length: 10 }, (_, i) => ({ id: String(i), email: i + '@test' }));
  const batches = [], delays = [], cookies = [];
  function post(url, body, options) {
    requests.push(options.tags);
    const id = JSON.parse(body).email.split('@')[0];
    return { status: statuses.shift() ?? 200, cookies: { focus_session: [{ value: 'session' + id }] },
      json: () => ({ user: { id }, csrfToken: 'csrf' + id }) };
  }
  const script = readFileSync(new URL('./workload.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '')
    .replace('export default function (sessions)', 'function workload(sessions)')
    .replace(/export (const|function) /g, '$1 ');
  const api = runInNewContext(script + '\n({ setup, workload, finish })', {
    __ENV: { PERF_SCENARIO: 'read', PERF_VUS: '10' }, __VU: 8, console: { warn() {} },
    open: () => JSON.stringify({ version: 1, origin: 'http://127.0.0.1:55440', accounts }),
    Rate: class { add() {} }, Counter: class { add() {} }, thresholds,
    check: () => true, fail: message => assert.fail(message), sleep: seconds => delays.push(seconds),
    http: { expectedStatuses: () => {}, CookieJar: class {}, post,
      cookieJar: () => ({ set: (origin, key, value) => cookies.push(value) }),
      batch: batch => {
        batches.push(batch.length);
        assert.equal(new Set(batch.map(r => r.params.jar)).size, batch.length);
        return batch.map(r => post(r.url, r.body, r.params));
      },
      request: (method, url, body, options) => {
      if (options.tags.name === 'me') {
        assert.equal(options.headers['X-CSRF-Token'], 'csrf7');
        throw Error('stop after first request');
      }
      requests.push(options.tags);
      return { status: 200, json: () => ({ user: { id: '0' }, csrfToken: 'csrf' }) };
    } },
  });
  return { ...api, batches, requests, delays, cookies, accounts };
}

test('setup isolates sessions in pairs and separates startup and teardown latency', async () => {
  const { setup, workload, finish, batches, requests, accounts, cookies } = await harness();
  const sessions = setup();
  assert.deepEqual(batches, [2, 2, 2, 2, 2]);
  assert.throws(() => workload(sessions), /stop after first request/);
  finish();
  assert.deepEqual(cookies, ['session7', 'session0']);
  assert.deepEqual(requests.map(tag => tag.name), [...Array(10).fill('login'), 'teardown_login', 'teardown_identity', 'teardown_logout']);
  assert.ok(requests.every(tag => tag.phase === 'auth'));
  for (const mode of ['advisory', 'enforce']) {
    const policy = thresholds('smoke', accounts, mode);
    assert.ok(Object.hasOwn(policy, 'http_req_duration{name:login}'));
    assert.ok(Object.hasOwn(policy, 'http_req_duration{name:teardown_login}'));
  }
});

test('only the busy account retries with bounded backoff', async () => {
  const h = await harness([503, 200, 503, 200]);
  assert.equal(h.setup().length, 10);
  assert.equal(h.requests.length, 12);
  assert.deepEqual(h.delays, [0.25, 0.5]);
});

test('setup stops on exhausted retries, rate limits and invalid credentials', async () => {
  for (const status of [503, 429, 401]) {
    const h = await harness([status, 200, status, status]);
    assert.throws(h.setup, new RegExp('got ' + status));
    assert.equal(h.requests.length, status === 503 ? 4 : 2);
  }
});
