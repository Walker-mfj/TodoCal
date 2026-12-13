// Only trusted default-branch code runs with the webhook secret. No artifacts,
// logs, commit messages, or code from the failed revision are read/executed.
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Run names can be dynamic (for example "Performance scheduled nightly").
// Identify watched workflows by their stable repository path instead.
const workflows = new Set([
  '.github/workflows/performance-scheduled.yml',
  '.github/workflows/performance.yml',
]);
const failures = new Set(['failure', 'timed_out']);
const bounded = (text, limit) => String(text ?? 'unknown').replace(/[\r\n\t]/g, ' ').slice(0, limit);
const escapeSlack = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function failedRun(event, repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? '')) throw new Error('Invalid repository metadata');
  const run = event.workflow_run;
  if (event.action !== 'completed' || run?.status !== 'completed' || !failures.has(run?.conclusion)
      || run?.head_repository?.full_name !== repository || !['schedule', 'workflow_dispatch'].includes(run?.event)
      || !workflows.has(run?.path)) return null;
  if (!Number.isSafeInteger(run.id) || run.id <= 0 || !Number.isSafeInteger(run.run_attempt) || run.run_attempt <= 0
      || typeof run.head_sha !== 'string' || run.head_sha.length !== 40 || !/^[0-9a-f]{40}$/.test(run.head_sha)) throw new Error('Invalid failed-run metadata');
  return run;
}

export function payload(run, repository, jobs) {
  const url = `https://github.com/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}`;
  const failed = jobs?.filter(job => failures.has(job?.conclusion));
  let detail = 'Job details unavailable; open the run for logs.';
  if (failed?.length) detail = failed.slice(0, 8).map(job => {
    const steps = job.steps?.filter(step => failures.has(step?.conclusion)).slice(0, 3);
    return bounded(job.name, 100) + (steps?.length ? ': ' + steps.map(step => bounded(step.name, 100)).join(', ') : '');
  }).join('\n');
  else if (jobs) detail = 'No failed job details returned; inspect the run.';
  const plain = text => ({ type: 'plain_text', text, emoji: false });
  const identity = `Run ${run.id} · attempt ${run.run_attempt}`;
  const fields = [
    `Workflow: ${bounded(run.name, 160)}`, `Status: ${run.conclusion}`,
    `Repository: ${repository}`, `Branch: ${bounded(run.head_branch, 120)}`,
    `Revision: ${run.head_sha.slice(0, 12)}`, `Trigger: ${run.event}`,
  ];
  return {
    text: escapeSlack(`TodoCal performance failed — ${identity}\n${fields.join('\n')}\nFailed jobs: ${detail}\n${url}`),
    mrkdwn: false, unfurl_links: false, unfurl_media: false,
    blocks: [
      { type: 'header', text: plain('🔴 TodoCal performance failed') },
      { type: 'context', elements: [plain(identity)] },
      { type: 'section', fields: fields.map(plain) },
      { type: 'section', text: plain('Failed jobs / steps\n' + detail.slice(0, 2700)) },
      { type: 'context', elements: [plain('A workflow failure does not necessarily mean a performance regression.')] },
      { type: 'actions', elements: [{ type: 'button', text: plain('Open failed run'), url }] },
    ],
  };
}

function webhookURL(value) {
  if (!value) throw new Error('Missing SLACK_PERFORMANCE_WEBHOOK_URL repository secret; Slack alert was not sent');
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid Slack webhook configuration'); }
  if (url.protocol !== 'https:' || url.hostname !== 'hooks.slack.com' || url.port || url.username || url.password
      || url.search || url.hash || !/^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
    throw new Error('Invalid Slack webhook configuration');
  }
  return url;
}

export async function notify(event, env, request = fetch) {
  const run = failedRun(event, env.GITHUB_REPOSITORY);
  if (!run) return 'No alert: run is not a watched performance failure.';
  const webhook = webhookURL(env.SLACK_PERFORMANCE_WEBHOOK_URL);
  let jobs;
  // Job names are optional enrichment: a GitHub API outage must not suppress
  // the failure alert. Never forward API response bodies or request errors.
  if (env.GH_TOKEN) {
    try {
      const response = await request(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`, {
        headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        const body = await response.json();
        if (Array.isArray(body.jobs)) jobs = body.jobs;
      }
    } catch { /* Send the run link even if job enrichment fails. */ }
  }
  await deliver(webhook, payload(run, env.GITHUB_REPOSITORY, jobs), request);
  return 'Slack failure alert delivered.';
}

export async function notifyReset(env, request = fetch) {
  const { PREVIOUS_BASELINE: from, BASELINE: to, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = env;
  if (![from, to].every(value => /^[a-f0-9]{40}$/.test(value)) || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[1-9]\d*$/.test(id)) {
    throw Error('Invalid schema reset metadata');
  }
  const text = `TodoCal performance baseline reset — database schema changed (migrations or runner).\nPrevious: ${from}\nNew: ${to}\nNo cross-schema timing comparison.\nhttps://github.com/${repo}/actions/runs/${id}`;
  await deliver(webhookURL(env.SLACK_PERFORMANCE_WEBHOOK_URL), { text, mrkdwn: false, unfurl_links: false }, request);
  return 'Slack schema reset alert delivered.';
}

async function deliver(webhook, body, request) {
  let response;
  try {
    response = await request(webhook, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (response.status === 200 && (await response.text()).trim() === 'ok') return;
  } catch { throw new Error('Slack delivery failed or timed out; no automatic retry (delivery may be uncertain)'); }
  throw new Error(`Slack rejected the alert (HTTP ${response.status}); inspect webhook configuration`);
}

const summary = message => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Performance Slack alert\n\n${message}\n`);
};
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const result = process.argv[2] === 'reset' ? await notifyReset(process.env) : await notify(event, process.env);
    summary(result);
    console.log(result);
  } catch (error) {
    // Delivery errors are sanitized above; never print credential-bearing fetch errors.
    const message = error instanceof SyntaxError ? 'Invalid workflow event JSON; no alert sent' : error.message;
    summary(message);
    console.error(message);
    process.exitCode = 1;
  }
}
