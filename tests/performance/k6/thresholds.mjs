// Kept independent of k6 so CI can verify both policies without a load run.
export function thresholds(scenario, accounts, latencyMode = 'enforce') {
  if (!['enforce', 'advisory'].includes(latencyMode)) throw new Error('invalid latency mode');
  const latency = latencyMode === 'enforce';
  return {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true, delayAbortEval: '3s' }],
    'http_req_duration{phase:workload}': latency ? [{ threshold: 'p(95)<3000', abortOnFail: true, delayAbortEval: '5s' }] : [],
    business_failures: [{ threshold: 'rate==0', abortOnFail: true }],
    checks: ['rate==1'],
    iterations: ['count>0'],
    ...Object.fromEntries(['login', 'me', 'tasks', 'calendar', 'weekly_report', 'monthly_report', 'foreign_task_denied', 'create_task', 'replay_create', 'complete_task', 'replay_completion', 'stale_revision_denied', 'verify_task', 'teardown_login', 'teardown_identity', 'teardown_logout'].map(name => [`http_req_duration{name:${name}}`, []])),
    ...Object.fromEntries(['tasks', 'calendar', 'weekly_report', 'monthly_report', ...(scenario === 'read' ? [] : ['create_task', 'complete_task'])].map(name => [`http_req_duration{name:${name}}`, latency ? ['p(95)<3000'] : []])),
    ...Object.fromEntries(accounts.map(account => [`successful_mutations{account:${account.id}}`, ['count>=0']])),
  };
}
