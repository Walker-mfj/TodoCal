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

test('startup and teardown authentication use separate latency series outside workload', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const requests = [];
  const accounts = [{ id: 'one', email: 'one@test' }, { id: 'two', email: 'two@test' }];
  const script = readFileSync(new URL('./workload.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '')
    .replace('export default function ()', 'function workload()')
    .replace(/export (const|function) /g, '$1 ');
  runInNewContext(script + '\nlogin(fixture.accounts[0]); finish();', {
    __ENV: { PERF_SCENARIO: 'smoke' },
    open: () => JSON.stringify({ version: 1, origin: 'http://127.0.0.1:55440', accounts }),
    Rate: class { add() {} }, Counter: class { add() {} }, thresholds,
    check: () => true, fail: message => assert.fail(message), sleep: () => {},
    http: { expectedStatuses: () => {}, request: (method, url, body, options) => {
      requests.push(options.tags);
      return { status: 200, json: () => ({ user: { id: 'one' }, csrfToken: 'csrf' }) };
    } },
  });
  assert.deepEqual(requests.map(tag => tag.name), ['login', 'teardown_login', 'teardown_identity', 'teardown_logout']);
  assert.ok(requests.every(tag => tag.phase === 'auth'));
  for (const mode of ['advisory', 'enforce']) {
    const policy = thresholds('smoke', accounts, mode);
    assert.ok(Object.hasOwn(policy, 'http_req_duration{name:login}'));
    assert.ok(Object.hasOwn(policy, 'http_req_duration{name:teardown_login}'));
  }
});
