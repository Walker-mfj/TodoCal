// Offline checks against TestLifecycleTelemetry stdout. No provider credentials.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("./monitoring.json", import.meta.url)));
const [flag, path] = process.argv.slice(2);
assert(flag === "--check" && path, "usage: node deploy/lifecycle/checkMonitoring.mjs --check FILE");
const log = readFileSync(path, "utf8");
assert.match(log, /--- PASS: TestLifecycleTelemetry /);
const events = log.split("\n").filter(line => line.includes('"msg":"lifecycle"'))
  .map(line => JSON.parse(line.slice(line.indexOf("{"))));
const gauges = new Set();
for (const event of events) {
  assert.equal(event.environment, "staging");
  assert.equal(event.service, "api");
  const fields = manifest.events[event.event];
  assert(fields, "unexpected lifecycle event");
  for (const [field, metric] of Object.entries(fields)) {
    if (field === "signal") {
      assert.equal(event.event, "lifecycle_health");
    } else {
      if (!(field in event)) continue;
      assert(Number.isFinite(event[field]) && event[field] >= 0, field);
    }
    gauges.add(metric);
  }
}
// Fresh databases have no last_autovacuum until the first automatic vacuum.
const tables = events.filter(e => e.event === "lifecycle_postgres" && e.table_name);
assert.equal(new Set(tables.map(e => e.table_name)).size, 13);
for (const name of ["auth_attempts", "push_subscriptions"]) assert(tables.some(t => t.table_name === name));
for (const table of tables) {
  if (table.autovacuum_count > 0) assert("last_autovacuum_unix" in table, table.table_name);
}
const declared = new Set(Object.values(manifest.events).flatMap(Object.values));
for (const metric of declared) {
  if (metric === "lc_last_autovacuum_unix" && tables.every(t => t.autovacuum_count === 0)) continue;
  assert(gauges.has(metric), metric);
}
for (const section of manifest.sections) {
  for (const row of section.rows) {
    let width = 0;
    for (const chart of row) {
      assert.doesNotMatch(chart.title, /[()]/);
      for (const metric of chart.metrics) assert(declared.has(metric), metric);
      width += chart.width;
    }
    assert.equal(width, 12);
  }
}

const health = events.filter(e => e.event === "lifecycle_health");
assert.equal(new Set(health.map(e => e.job)).size, 5);
const undo = health.find(e => e.job === "undo");
assert.equal(undo.mode, "dry_run");
assert.equal(undo.backlog, undo.eligible + undo.blocked);
assert.equal(undo.blocked, 2);
assert.equal(undo.growth_days, 3);
assert.equal(undo.deleted_today, 0);
const daily = events.find(e => e.event === "lifecycle_daily" && e.job === "undo");
assert.equal(daily.day_start_unix % 86400, 0);
assert.equal(daily.day_start_unix + 86401, undo.last_success_unix);
const db = events.find(e => e.database_bytes);
assert.equal(db.database_bytes, db.database_budget_ratio * 2 ** 30);

// Replace the provider-only samples CTE with pre-merged rows in SQLite.
const query = readFileSync(new URL("./jobAlerts.sql", import.meta.url), "utf8");
const ranked = query.search(/\branked\s+AS\s*\(/i);
assert(ranked >= 0, "jobAlerts.sql must rank the pre-merged samples");
const dbTest = new DatabaseSync(":memory:");
dbTest.exec(`
  CREATE TABLE samples(time, stamp, job, mode, series, failures, paused, present);
  INSERT INTO samples VALUES
    (1, 10, 'undo','dry_run','undo/dry_run',0,0,3),
    (1, 11, 'undo','apply','undo/apply',3,0,3),
    (1, 11, 'tasks','apply','tasks/apply',4,0,3),
    (1, 11, 'tasks','dry_run','tasks/dry_run',3,0,3),
    (2, 20, 'undo','apply','undo/apply',3,0,3),
    (2, 21, 'undo','off','undo/off',3,0,3),
    (3, 30, 'undo','apply','undo/apply',3,1,3),
    (4, 40, 'undo','apply','undo/apply',3,0,2),
    (5, 50, 'tasks','dry_run','tasks/dry_run',4,0,3);
`);
const rows = dbTest.prepare("WITH " + query.slice(ranked)).all();
assert.deepEqual(rows.map(row => Object.values(row)), [
  [1, "undo/apply", 3],
  [5, "tasks/dry_run", 4],
]);
dbTest.close();

// Replay boundary values and recovery against the proposed thresholds only.
function fires(id, sample) {
  const rule = manifest.alerts[id];
  if (["job", "measurement"].includes(rule.scope) && !["dry_run", "apply"].includes(sample.mode)) return false;
  if (rule.scope === "job" && sample.paused !== 0) return false;
  if (rule.suppressWhen && sample[rule.suppressWhen] !== 0) return false;
  const value = sample[rule.field];
  if (!Number.isFinite(value)) return false;
  switch (rule.operator) {
    case "higher_than": return value > rule.value;
    case "higher_than_or_equal": return value >= rule.value;
    default: assert.fail(rule.operator);
  }
}
for (const [id, field, below, breach] of [
  ["signal", "health_age_seconds", 2699, 2700],
  ["late", "success_age_seconds", 172800, 172801],
  ["errors", "consecutive_failures", 2, 3],
  ["measurementErrors", "measurement_failures", 2, 3],
  ["stale", "measurement_stale", 0, 1],
  ["growth", "growth_days", 2, 3],
  ["warning", "database_budget_ratio", 0.8, 0.81],
  ["critical", "database_budget_ratio", 0.9, 0.91],
]) {
  const bad = { ...undo, [field]: breach };
  assert.deepEqual([below, breach, 0].map(v => fires(id, { ...undo, [field]: v })), [false, true, false], id);
  if (["late", "errors", "growth"].includes(id)) {
    assert(fires(id, { ...bad, mode: "apply" }));
    assert(!fires(id, { ...bad, mode: "off" }));
    assert(!fires(id, { ...bad, paused: 1 }));
  }
}
const spent = { ...undo, mode: "apply", budget_exhausted: 1, success_age_seconds: 172801, consecutive_failures: 3 };
assert(fires("growth", spent));
assert(fires("errors", spent));
assert(!fires("late", spent));
assert(!fires("growth", { ...spent, measurement_stale: 1 }));
assert(!fires("growth", { ...spent, paused: 1 }));
assert(fires("stale", { ...spent, measurement_stale: 1 }));
assert(fires("measurementErrors", { ...spent, measurement_failures: 3, paused: 1 }));
assert(!fires("measurementErrors", { ...spent, measurement_failures: 3, mode: "off" }));
console.log("Local event, layout and threshold checks passed. Provider delivery and incidents untested.");
