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
