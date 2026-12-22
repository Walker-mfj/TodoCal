import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { securityHeaders } from './security.mjs';

const output = fileURLToPath(new URL('../../apps/web/out/', import.meta.url));
const origin = 'https://todocal.digitalhome.workers.dev';
const digest = data => createHash('sha256').update(data).digest('hex');
const asset = /^_next\/static\/(?:chunks|media)\/[a-zA-Z0-9_.-]{8,200}\.(?:js|css|woff2?|ttf|otf|svg|png|ico|webp|gif|avif|jpe?g)$/;

export function prepare(dir, buildId) {
  const hashes = new Set();
  const files = {};
  for (const path of readdirSync(dir, { recursive: true })) {
    if (path.endsWith('.map')) throw Error('Public source map');
    if (path.endsWith('.html')) {
      const html = readFileSync(join(dir, path), 'utf8');
      for (const [, code] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
        if (code) hashes.add("'sha256-" + createHash('sha256').update(code).digest('base64') + "'");
      }
    }
    if (asset.test(path)) files[path] = digest(readFileSync(join(dir, path)));
  }
  if (!Object.keys(files).length || !hashes.size) throw Error('Empty static export');
  const csp = "default-src 'self'; script-src 'self' " + [...hashes].join(' ') +
    "; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'; report-uri /api/csp-report";
  const headers = { ...securityHeaders, 'Content-Security-Policy-Report-Only': csp };
  const lines = Object.entries(headers).map(([name, value]) => '  ' + name + ': ' + value);
  if (lines.some(line => line.length > 2000)) throw Error('Static header too long');
  writeFileSync(join(dir, '_headers'), ['/*', ...lines, '/version.json', '  Cache-Control: no-store', '/release-assets.json', '  Cache-Control: no-store', ''].join('\n'));
  writeFileSync(join(dir, 'release-assets.json'), JSON.stringify([{ buildId, files }]));
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ buildId, assetWindow: true }));
}

export function checkHeaders(headers, html) {
  for (const [key, value] of Object.entries(securityHeaders)) {
    if (headers.get(key) !== value) throw Error('Unexpected response header ' + key);
  }
  if (html && !headers.get('Content-Security-Policy-Report-Only')?.includes("script-src 'self' 'sha256-")) {
    throw Error('Missing CSP report-only policy');
  }
}

async function get(path, check = false) {
  const response = await fetch(origin + '/' + path, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error('Missing release dependency ' + path);
  if (check) checkHeaders(response.headers, path === '');
  return Buffer.from(await response.arrayBuffer());
}

// Each manifest entry describes only its original export. Never recursively
// retain the previous union. Repeating a known build also supports rollback.
export async function retain(dir, read = get) {
  const [current] = JSON.parse(readFileSync(join(dir, 'release-assets.json')));
  const previous = JSON.parse(await read('version.json'));
  if (!previous.assetWindow) {
    console.warn('::warning::Legacy deployment has no dependency manifest. Retention starts with this build.');
    return;
  }
  const releases = JSON.parse(await read('release-assets.json'));
  if (releases[0]?.buildId !== previous.buildId) throw Error('Inconsistent live release');
  const keep = releases.filter(r => r.buildId !== current.buildId).slice(0, 2);
  for (const { files } of keep) {
    if (Object.keys(files).length > 2000) throw Error('Oversized dependency set');
    for (const [path, hash] of Object.entries(files)) {
      if (!asset.test(path)) throw Error('Unsafe dependency path');
      const target = join(dir, path);
      const data = existsSync(target) ? readFileSync(target) : await read(path);
      if (digest(data) !== hash) throw Error('Asset collision or integrity mismatch: ' + path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
  }
  writeFileSync(join(dir, 'release-assets.json'), JSON.stringify([current, ...keep]));
}

export async function verify(dir, read = get) {
  const { buildId } = JSON.parse(readFileSync(join(dir, 'version.json')));
  const actual = JSON.parse(await read('version.json'));
  if (!buildId || actual.buildId !== buildId) throw Error('Published buildId mismatch');
  const manifest = await read('release-assets.json');
  if (!readFileSync(join(dir, 'release-assets.json')).equals(manifest)) throw Error('Published asset window mismatch');
  const html = await read('', true);
  if (!html.equals(readFileSync(join(dir, 'index.html')))) throw Error('Published HTML mismatch');
  for (const { files } of JSON.parse(manifest)) {
    const script = Object.keys(files).find(key => key.endsWith('.js'));
    if (!script || digest(await read(script, true)) !== files[script]) throw Error('Published script mismatch');
  }
  if (read === get && JSON.parse(await get('api/readyz', true)).status !== 'ready') throw Error('API unavailable');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'retain') await retain(output);
  else if (process.argv[2] === 'verify') {
    for (let attempt = 1; ; attempt++) {
      try { await verify(output); break; }
      catch (error) {
        if (attempt === 6) throw error;
        await new Promise(done => setTimeout(done, 5000));
      }
    }
  } else throw Error('Expected retain or verify');
}
