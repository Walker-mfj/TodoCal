import { expect, test } from "vitest";
import { createErrorReporter } from "./monitoring";

test("monitoring scrubs private data, deduplicates and caps sends", () => {
  const events: unknown[] = [];
  let now = 0;
  const report = createErrorReporter(
    (e) => {
      events.push(e);
    },
    () => now,
  );
  const event = (line: number) => ({
    user: { email: "private@example.com" },
    request: { cookies: "secret" },
    exception: {
      values: [
        {
          type: "TypeError",
          value: "private task",
          stacktrace: {
            frames: [
              {
                filename: "https://app.example/_next/static/a.js?secret=yes",
                lineno: line,
                function: "save",
                vars: { password: "secret" },
              },
            ],
          },
        },
      ],
    },
  });
  for (let i = 0; i < 100; i++) report(event(i % 10));
  expect(events).toHaveLength(5);
  expect(JSON.stringify(events)).not.toMatch(/private|password|secret|cookies/);
  now = 60001;
  report(event(0));
  expect(events).toHaveLength(5);
  for (let round = 0; round < 10; round++) {
    now += 300001;
    for (let i = 0; i < 10; i++) report(event(i));
  }
  expect(events).toHaveLength(20);
});
test("monitoring transport failures do not escape", () => {
  const report = createErrorReporter(() => {
    throw new Error("offline");
  });
  expect(() =>
    report({ exception: { values: [{ type: "Error" }] } }),
  ).not.toThrow();
});

test("preserves only a valid build revision for source map lookup", () => {
  const sent: unknown[] = [];
  const report = createErrorReporter((e) => sent.push(e));
  report({
    release: "a".repeat(40),
    exception: { values: [{ type: "Error" }] },
  });
  expect(sent[0]).toHaveProperty("release", "a".repeat(40));
});

const chunkEvent = (value: string, type = "ChunkLoadError") => ({
  exception: { values: [{ type, value }] },
});

test("chunk telemetry keeps only generated asset path and allowlisted failure kind", () => {
  const events: unknown[] = [];
  const report = createErrorReporter((event) => events.push(event));
  report(
    chunkEvent(
      "Failed to load chunk https://app.example/_next/static/chunks/abc-123.js?token=secret#private from module private task: Error: private cause",
    ),
  );
  expect(events[0]).toHaveProperty("tags", {
    chunk_path: "/_next/static/chunks/abc-123.js",
    chunk_load_kind: "unknown",
  });
  expect(JSON.stringify(events)).not.toMatch(
    /app.example|token|secret|private task|private cause/,
  );
});

test.each(["error", "timeout", "missing"])(
  "recognizes webpack %s without retaining the message",
  (kind) => {
    const events: unknown[] = [];
    createErrorReporter((event) => events.push(event))(
      chunkEvent(
        `Loading chunk 12 failed.\n(${kind}: https://app.example/_next/static/chunks/abc.css?secret=yes)`,
      ),
    );
    expect(events[0]).toHaveProperty("tags", {
      chunk_path: "/_next/static/chunks/abc.css",
      chunk_load_kind: kind,
    });
  },
);

test.each([
  "/private/task.js",
  "/_next/static/chunks/../secret.js",
  "/_next/static/chunks/%2e%2e/secret.js",
  "/_next/static/chunks/private%40example.com.js",
  "/_next/static/chunks/a.js/extra",
  "/_next/static/chunks/" + "a".repeat(161) + ".js",
  "data:private",
  "//private.example/secret.js",
])("rejects unsafe chunk path %s", (path) => {
  const events: unknown[] = [];
  createErrorReporter((event) => events.push(event))(
    chunkEvent(`Failed to load chunk ${path} from module private`),
  );
  expect(events[0]).not.toHaveProperty("tags.chunk_path");
});

test("ignores caller tags and chunk-like messages on other errors", () => {
  const events: unknown[] = [];
  createErrorReporter((event) => events.push(event))({
    ...chunkEvent(
      "Failed to load chunk /_next/static/chunks/a.js",
      "TypeError",
    ),
    tags: { chunk_path: "private", route: "secret" },
  });
  expect(events[0]).not.toHaveProperty("tags");
});

test("distinct failed chunks are reported while repeats remain deduplicated", () => {
  const events: unknown[] = [];
  const report = createErrorReporter((event) => events.push(event));
  report(
    chunkEvent(
      "Failed to load chunk /_next/static/chunks/a.js from module private",
    ),
  );
  report(
    chunkEvent(
      "Failed to load chunk /_next/static/chunks/b.js from module private",
    ),
  );
  report(
    chunkEvent(
      "Failed to load chunk /_next/static/chunks/a.js from module private",
    ),
  );
  expect(events).toHaveLength(2);
});
