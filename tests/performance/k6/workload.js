// Native k6 ES module; deliberately no remote imports or arbitrary target URL.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Rate, Counter } from 'k6/metrics';
import { thresholds } from './thresholds.mjs';
const ORIGIN = 'http://127.0.0.1:55440';
const fixture = JSON.parse(open(__ENV.PERF_MANIFEST));
const scenario = __ENV.PERF_SCENARIO || 'smoke';
const vus = Number(__ENV.PERF_VUS || (scenario === 'smoke' ? 2 : 5));
const duration = __ENV.PERF_DURATION || (scenario === 'smoke' ? '5s' : '30s');
if (!['smoke', 'read', 'mixed'].includes(scenario) || !Number.isInteger(vus) || vus < 1 || vus > 20 || !/^\d+s$/.test(duration) || Number(duration.slice(0,-1)) < 1 || Number(duration.slice(0,-1)) > 120) throw new Error('bounded workload options required');
if (fixture.version !== 1 || fixture.origin !== ORIGIN || fixture.accounts.length < Math.max(2, vus) || new Set(fixture.accounts.map(a => a.id)).size !== fixture.accounts.length) throw new Error('invalid isolated fixture');
const successfulMutations = new Counter('successful_mutations');
const businessFailures = new Rate('business_failures');
export const options = {
  scenarios: { workload: { executor: 'constant-vus', vus, duration, gracefulStop: '20s' } },
  noCookiesReset: true,
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  setupTimeout: '30s', teardownTimeout: '30s',
  thresholds: thresholds(scenario, fixture.accounts, __ENV.PERF_LATENCY_MODE || 'enforce'),
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response'],
};
export function setup() {
  // Explicit zeros distinguish a read-only/unused account from missing evidence.
  for (const account of fixture.accounts) successfulMutations.add(0, { account: account.id });
  // Match the API's two active password workers before the timed scenario.
  const sessions = [];
  for (let i = 0; i < vus; i += 2) {
    sessions.push(...login(fixture.accounts.slice(i, Math.min(i + 2, vus)), 'login'));
  }
  return sessions;
}
let csrf;
function assert(ok, name) {
  check(ok, { [name]: value => value }); businessFailures.add(!ok);
  if (!ok) fail(name); // Never print response bodies, cookies or credentials.
}
function request(method, path, body, name, status = 200, key) {
  const headers = { Origin: ORIGIN, 'Content-Type': 'application/json' };
  if (csrf) headers['X-CSRF-Token'] = csrf;
  if (key) headers['Idempotency-Key'] = key;
  const response = http.request(method, ORIGIN + path, body === undefined ? null : JSON.stringify(body), {
    headers, timeout: '10s', redirects: 0, tags: { name, phase: name.startsWith('teardown_') ? 'auth' : 'workload' }, responseCallback: http.expectedStatuses(status),
  });
  assert(response.status === status, name + ': expected HTTP ' + status + ', got ' + response.status);
  return response;
}
function login(accounts, name) {
  const requests = accounts.map(account => ({
    method: 'POST', url: ORIGIN + '/api/v1/auth/login',
    body: JSON.stringify({ email: account.email, password: 'TodoCal-local-perf-only-2026' }),
    params: {
      jar: new http.CookieJar(), headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      timeout: '10s', redirects: 0, tags: { name, phase: 'auth' }, responseCallback: http.expectedStatuses(200),
    },
  }));
  return http.batch(requests).map((response, i) => {
    // A 429 lasts longer than the setup budget. Only retry temporary overload.
    for (let retry = 0; response.status === 503 && retry < 2; retry++) {
      console.warn(name + ': HTTP 503, retry ' + (retry + 1));
      sleep(0.25 * 2 ** retry);
      const { url, body, params } = requests[i];
      response = http.post(url, body, params);
    }
    assert(response.status === 200, name + ': expected HTTP 200, got ' + response.status);
    const result = response.json();
    const session = response.cookies.focus_session?.[0]?.value;
    assert(result.user?.id === accounts[i].id && !!result.csrfToken && !!session, 'real login identity');
    return { session, csrfToken: result.csrfToken };
  });
}
function useSession(auth) {
  http.cookieJar().set(ORIGIN, 'focus_session', auth.session, { path: '/' });
  csrf = auth.csrfToken;
}
export default function (sessions) {
  try {
    if (!csrf) useSession(sessions[__VU - 1]);
    iteration();
  } catch (error) {
    businessFailures.add(true);
    throw error;
  }
}
function iteration() {
  const account = fixture.accounts[__VU - 1];
  const me = request('GET', '/api/v1/auth/me', undefined, 'me').json();
  assert(me.user.id === account.id, 'account isolation');
  const tasks = request('GET', '/api/v1/tasks?limit=20', undefined, 'tasks').json();
  assert(Array.isArray(tasks.items) && tasks.items.length <= 20, 'bounded task list');
  const calendar = request('GET', `/api/v1/calendar?from=${fixture.date}&to=${fixture.nextDate}`, undefined, 'calendar').json();
  assert(calendar.from === fixture.date && calendar.to === fixture.nextDate && Array.isArray(calendar.days) && calendar.days.length === 1 && Array.isArray(calendar.tasks), 'calendar range and shape');
  for (const period of ['week', 'month']) {
    const report = request('GET', `/api/v1/reports/period?period=${period}&date=${fixture.date}`, undefined, period === 'week' ? 'weekly_report' : 'monthly_report').json();
    assert(report.period === period && Array.isArray(report.days) && report.days.length >= 1 && report.metrics && report.metrics.planned >= 0 && report.metrics.completed >= 0 && report.metrics.completedTasks >= 0 && (report.metrics.percentage === null || (report.metrics.percentage >= 0 && report.metrics.percentage <= 100)), period + ' report invariants');
  }
  const foreign = fixture.accounts[__VU % fixture.accounts.length];
  request('GET', '/api/v1/tasks/' + foreign.taskId, undefined, 'foreign_task_denied', 404);
  if (scenario !== 'read') {
    const key = crypto.randomUUID();
    const input = { title: `k6:${account.id}:${__VU}:${__ITER}` };
    const created = request('POST', '/api/v1/tasks', input, 'create_task', 201, key).json();
    assert(created.title === input.title && created.revision === 1, 'created task state');
    const replay = request('POST', '/api/v1/tasks', input, 'replay_create', 201, key).json();
    assert(replay.id === created.id && replay.revision === 1, 'idempotent create');
    const completionKey = crypto.randomUUID();
    const completion = { complete: true, expectedRevision: created.revision };
    const completed = request('POST', '/api/v1/tasks/' + created.id + '/completion', completion, 'complete_task', 200, completionKey).json();
    assert(completed.id === created.id && completed.status === 'complete' && completed.revision === 2, 'completed task state');
    const replayed = request('POST', '/api/v1/tasks/' + created.id + '/completion', completion, 'replay_completion', 200, completionKey).json();
    assert(replayed.revision === completed.revision && replayed.id === completed.id, 'idempotent completion');
    request('PATCH', '/api/v1/tasks/' + created.id, { title: 'stale', expectedRevision: 1 }, 'stale_revision_denied', 409, crypto.randomUUID());
    const persisted = request('GET', '/api/v1/tasks/' + created.id, undefined, 'verify_task').json();
    assert(persisted.title === input.title && persisted.revision === 2 && persisted.status === 'complete', 'persisted task correctness');
    successfulMutations.add(1, { account: account.id });
  }
  sleep(0.25); // Bound request rate and data growth even on very fast hosts.
}
// Database event counts/ownership are checked by perfhttp -verify after all VUs
// have stopped; this catches duplicate events invisible to receipt replay checks.
export function teardown() {
  try { finish(); } catch (error) {
    businessFailures.add(true);
    throw error;
  }
}
function finish() {
  useSession(login([fixture.accounts[0]], 'teardown_login')[0]);
  const me = request('GET', '/api/v1/auth/me', undefined, 'teardown_identity').json();
  assert(me.user.id === fixture.accounts[0].id, 'teardown authentication');
  request('POST', '/api/v1/auth/logout', {}, 'teardown_logout');
}
