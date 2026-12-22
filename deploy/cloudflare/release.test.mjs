import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkHeaders, prepare, retain, verify } from './release.mjs';
import worker from './worker.mjs';
import { securityHeaders } from './security.mjs';

test('old lazy imports survive forward deploy and rollback, then expire', async t => {
  const root = mkdtempSync(join(tmpdir(), 'release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function build(id, folder = id) {
    const dir = join(root, folder);
    for (const path of ['chunks/calendar.js', 'chunks/calendar.css', 'media/fontfile.woff2']) {
      const file = join(dir, '_next/static', path.replace('.', id + '.'));
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, id);
    }
    writeFileSync(join(dir, 'index.html'), '<script>boot("' + id + '")</script>');
    prepare(dir, id);
    return dir;
  }
  const read = dir => async path => readFileSync(join(dir, path || 'index.html'));
  const a = build('a'), b = build('b'), rollback = build('a', 'rollback');
  await retain(b, read(a));
  await retain(rollback, read(b));
  for (const [dir, old] of [[b, 'a'], [rollback, 'b']]) {
    for (const path of ['chunks/calendar.js', 'chunks/calendar.css', 'media/fontfile.woff2'])
      assert.equal(String(await read(dir)('_next/static/' + path.replace('.', old + '.'))), old);
    await verify(dir, read(dir));
  }
  await assert.rejects(verify(rollback, read(b)), /buildId/);
  const c = build('c'), d = build('d');
  await retain(c, read(rollback));
  await retain(d, read(c));
  await assert.rejects(read(d)('_next/static/chunks/calendarb.js'), /ENOENT/);
  writeFileSync(join(d, 'secret.map'), 'private');
  assert.throws(() => prepare(d, 'd'), /source map/);
  const headers = String(await read(a)('_headers'));
  assert.match(headers, /Content-Security-Policy-Report-Only: .*'sha256-/);
  assert.throws(() => checkHeaders(new Headers(), false), /Unexpected response header/);
  assert.throws(() => checkHeaders(new Headers(securityHeaders), true), /Missing CSP/);
  for (const [key, value] of Object.entries(securityHeaders)) {
    assert.ok(headers.includes(key + ': ' + value));
    for (const path of ['readyz', 'v1/tasks','internal/deploy']) {
      const response = await worker.fetch(new Request('https://example.org/api/' + path), {});
      assert.equal(response.headers.get(key), value);
    }
  }
});
