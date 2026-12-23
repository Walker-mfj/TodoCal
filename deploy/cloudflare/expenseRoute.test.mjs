import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {prepareExpense} from '../expense/release.mjs';
import {checkHeaders} from './release.mjs';
import worker from './worker.mjs';

const request = (path, method = 'GET') => new Request('https://app.example' + path, {
  method,
  headers: {
    Cookie: 'focus_session=private', Authorization: 'Bearer private',
    'X-CSRF-Token': 'private', 'X-TodoCal-Proxy-Secret': 'private',
    'CF-Connecting-IP': '192.0.2.1', Referer: 'https://app.example/private',
  },
});

test('Expense serves its own HTML and assets without credentials, queries or private response headers', async () => {
  for (const [input, output, method] of [
    ['/expense?private=1', '/index.html', 'GET'],
    ['/expense/', '/index.html', 'HEAD'],
    ['/expense/_next/static/chunks/example.js?private=1', '/_next/static/chunks/example.js', 'GET'],
    ['/expense//other.example', '//other.example', 'GET'],
  ]) {
    let sent;
    const response = await worker.fetch(request(input, method), {
      EXPENSE: {fetch: async req => {
        sent = req;
        return new Response(method === 'HEAD' ? null : 'asset', {headers: {
          'Set-Cookie': 'focus_session=spoof', 'X-Internal': 'private', 'Service-Worker-Allowed': '/',
          'Content-Security-Policy-Report-Only': "script-src 'self' 'sha256-example'",
        }});
      }},
    });
    assert.equal(sent.url, 'https://expense.internal' + output);
    assert.deepEqual([...sent.headers], []);
    assert.equal(sent.method, method);
    assert.equal(sent.redirect, 'manual');
    assert.equal(response.status, 200);
    assert.equal(await response.text(), method === 'HEAD' ? '' : 'asset');
    checkHeaders(response.headers, true);
    for (const key of ['Set-Cookie', 'X-Internal', 'Service-Worker-Allowed']) {
      assert.equal(response.headers.has(key), false);
    }
    assert.equal(response.headers.get('cache-control').includes('immutable'), output.startsWith('/_next/static/'));
  }
});

test('Expense boundaries leave TodoCal, its push worker and API routing intact', async () => {
  const ASSETS = {fetch: async () => new Response('TodoCal')};
  const env = {
    ASSETS, PROXY_SECRET: 'a'.repeat(64),
    EXPENSE: {fetch: async () => new Response('Expense')},
    TODOCAL_API: {fetch: async req => new Response(new URL(req.url).pathname + ':' + req.headers.get('Cookie'))},
  };
  for (const path of ['/', '/expenses', '/expense-test', '/sw.js', '/_next/static/script.js']) {
    assert.equal(await (await worker.fetch(request(path), env)).text(), 'TodoCal');
  }
  assert.equal(await (await worker.fetch(request('/expense'), {ASSETS})).text(), 'TodoCal');
  assert.equal(await (await worker.fetch(request('/api/v1/expenses'), env)).text(), '/api/v1/expenses:focus_session=private');
  assert.equal((await worker.fetch(request('/expense', 'POST'), env)).status, 405);
});

test('Expense never follows redirects, leaks upstream errors or falls back to another app', async () => {
  for (const [status, expected] of [[302, 503], [404, 404], [500, 503], [null, 503]]) {
    const response = await worker.fetch(request('/expense'), {EXPENSE: {fetch: async () => {
      if (!status) throw Error('offline');
      return new Response('private', {status, headers: {Location: 'https://elsewhere.example'}});
    }}});
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('location'), null);
    assert.equal(await response.text(), '');
  }
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'expense-release-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('private Worker and gateway binding activate only with the frontend switch', t => {
  const dir = fixture(t);
  for (const path of ['cloudflare', 'expense']) mkdirSync(join(dir, path));
  for (const path of ['cloudflare/configureDeployBinding.py', 'cloudflare/wrangler.jsonc', 'expense/wrangler.jsonc']) {
    copyFileSync(new URL('../' + path, import.meta.url), join(dir, path));
  }
  const config = folder => JSON.parse(readFileSync(join(dir, folder, 'wrangler.jsonc')));
  const privateWorker = config('expense');
  assert.equal(privateWorker.workers_dev, false);
  assert.equal(privateWorker.preview_urls, false);
  assert.equal(privateWorker.routes, undefined);
  assert.equal(privateWorker.assets.html_handling, 'none');
  const configure = flag => execFileSync('python3', [join(dir, 'cloudflare/configureDeployBinding.py')], {
    env: {PATH: process.env.PATH, NEXT_PUBLIC_EXPENSE_ENABLED: flag},
  });
  configure('false');
  const before = config('cloudflare');
  assert.equal(before.services, undefined);
  configure('true');
  const after = config('cloudflare');
  assert.deepEqual(after.services, [{binding: 'EXPENSE', service: privateWorker.name}]);
  assert.deepEqual(after.assets.run_worker_first, [...before.assets.run_worker_first, '/expense', '/expense/*']);
  assert.deepEqual(after.vpc_services, before.vpc_services);
});

test('reject a root-relative export and generate headers for integrated Expense', t => {
  const dir = fixture(t);
  const script = '_next/static/chunks/chunk1234.js';
  mkdirSync(join(dir, '_next/static/chunks'), {recursive: true});
  writeFileSync(join(dir, script), 'test');
  const html = prefix => writeFileSync(join(dir, 'index.html'), '<script>test</script><script src="' + prefix + '/' + script + '"></script>');
  html('');
  assert.throws(() => prepareExpense(dir), /integrated/);
  html('/expense');
  prepareExpense(dir);
  assert.match(readFileSync(join(dir, '_headers'), 'utf8'), /Content-Security-Policy-Report-Only/);
});
