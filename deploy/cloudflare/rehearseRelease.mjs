// node deploy/cloudflare/rehearseRelease.mjs <export A> <export B>
// Chromium uses the real exported documents and chunks, with synthetic API data.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { retain, verify } from './release.mjs';

const { chromium } = createRequire(new URL('../../apps/web/package.json', import.meta.url))('@playwright/test');
const [, , a, b] = process.argv;
assert(a && b, 'Supply two different static export directories');
const read = dir => async path => readFileSync(join(dir, path || 'index.html'));
const root = mkdtempSync(join(tmpdir(), 'todocal-tabs-'));
const browser = await chromium.launch();
const settings = { timezone: 'UTC', appearance: 'light', focusMinutes: 25,
  shortBreakMinutes: 5, longBreakMinutes: 15, sound: true, timerSound: 'classic', soundVolume: 75, revision: 1 };
const responses = {
  '/auth/me': { user: { id: 'test', email: 'test@example.org' }, settings, csrfToken: 'test' },
  '/settings': settings,
  '/notifications': { subscriptions: [], publicKey: '', preferences: { taskStart: false, deadline: false,
    focusComplete: false, breakComplete: false, leadMinutes: 5, quietStart: '', quietEnd: '', revision: 1 } },
  '/groups': { items: [] }, '/focus': { active: null, last: null },
  '/tasks': { items: [], nextCursor: null },
  '/calendar': { days: [], tasks: [], warnings: [], overlappingHistory: [] },
};
let live = a;
async function openSettings() {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const violations = [], chunks = [], missing = [], reads = [];
  page.on('console', msg => {
    if (/content security policy/i.test(msg.text())) violations.push(msg.text().slice(0, 120));
  });
  await page.addInitScript(() => {
    sessionStorage.setItem('focus:navigation:test', JSON.stringify({ page: 'settings' }));
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(1) || 'index.html';
    if (path === 'api/csp-report') {
      violations.push('CSP report');
      return route.fulfill({ status: 204 });
    }
    if (path.startsWith('api/v1/')) {
      const key = path.slice(6);
      reads.push(key);
      return route.fulfill({ json: responses[key] ?? { entries: [], focusSessions: [], completedIds: [] },
        headers: { 'X-Account-ID': 'test' } });
    }
    if (path.endsWith('.js')) chunks.push(path);
    const headers = {};
    if (path === 'index.html') {
      for (const line of String(await read(live)('_headers')).split('\n').slice(1)) {
        if (!line.startsWith('  ')) break;
        const pos = line.indexOf(':');
        headers[line.slice(2, pos)] = line.slice(pos + 2);
      }
    }
    try {
      await route.fulfill({ path: join(live, path), headers });
    } catch {
      missing.push(path);
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('https://todocal.test/');
  await page.getByLabel('Appearance').waitFor();
  console.log('Settings Calendar/backlog reads', reads.filter(p => ['/calendar','/tasks'].includes(p)).length);
  chunks.length = 0;
  return async () => {
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await page.locator('.fc').waitFor();
    const [current] = JSON.parse(await read(live)('release-assets.json'));
    const legacy = chunks.filter(path => !current.files[path]);
    assert(legacy.length, 'Use two builds with distinct lazy Calendar dependencies');
    assert.deepEqual(missing, []);
    assert.deepEqual(violations, []);
    console.log('Calendar loaded with', legacy.length, 'retained scripts and zero CSP violations');
    await page.close();
  };
}

async function publish(dir, name) {
  const target = join(root, name);
  cpSync(dir, target, { recursive: true });
  await retain(target, read(live));
  live = target;
  await verify(target, read(live));
}

try {
  const fromA = await openSettings();
  await publish(b, 'forward');
  await fromA();
  const fromB = await openSettings();
  await publish(a, 'rollback');
  await fromB();
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
