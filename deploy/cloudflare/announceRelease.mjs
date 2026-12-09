// Wait for the serving edge to see the build that was just published.
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const {buildId} = JSON.parse(readFileSync(new URL('../../apps/web/out/version.json', import.meta.url), 'utf8'));
execFileSync('curl', ['--fail','--silent','--show-error','--retry-all-errors','--retry','4','--max-time','15',
  '-X','POST','-H',`X-Expected-Build: ${buildId}`,'https://todocal.digitalhome.workers.dev/api/release-events'], {stdio:'inherit'});
