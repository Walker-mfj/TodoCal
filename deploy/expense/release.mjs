import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkHeaders, prepare, retain, verify} from '../cloudflare/release.mjs';

const output = fileURLToPath(new URL('../../apps/expense/out/', import.meta.url));
const origin = 'https://todocal.digitalhome.workers.dev/expense';

export function prepareExpense(dir) {
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  if (!html.includes('/expense/_next/static/') || /(?:src|href)=["']\/_next\//i.test(html)) {
    throw Error('Build the integrated Expense export before publishing');
  }
  prepare(dir, randomUUID());
}

async function read(path, check = false) {
  const response = await fetch(path ? origin + '/' + path : origin, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error('Missing Expense asset ' + path);
  if (check) checkHeaders(response.headers, path === '');
  return Buffer.from(await response.arrayBuffer());
}

// During first activation only the gateway checkout is available. Check the
// public HTML, security policy and at least one script on the mounted path.
async function probe() {
  const html = (await read('', true)).toString();
  const script = html.match(/src="\/expense\/(_next\/static\/chunks\/[\w.-]+\.js)"/)?.[1];
  if (!script) throw Error('Missing integrated Expense entry point');
  await read(script, true);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (command === 'prepare') prepareExpense(output);
  else if (command === 'retain') await retain(output, read);
  else if (command === 'probe' || command === 'verify') {
    for (let attempt = 1; ; attempt++) {
      try {
        if (command === 'probe') await probe();
        else await verify(output, read);
        break;
      } catch (error) {
        if (attempt === 6) throw error;
        await new Promise(done => setTimeout(done, 5000));
      }
    }
  } else throw Error('Expected prepare, retain, probe or verify');
}
