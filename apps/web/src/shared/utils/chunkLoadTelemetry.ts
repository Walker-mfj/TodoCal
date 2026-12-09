// Parse only known loader formats. Never forward the original message or cause.
const assetPath = /^\/_next\/static\/chunks\/[a-zA-Z0-9_-]{1,160}\.(?:js|css)$/;
export function chunkLoadTags(values: { type?: unknown; value?: unknown }[]) {
  const error = values
    .slice(0, 3)
    .find((value) => value.type === "ChunkLoadError");
  if (!error) return undefined;
  const tags: Record<string, string> = { chunk_load_kind: "unknown" };
  if (typeof error.value !== "string" || error.value.length > 8192) return tags;
  const webpack =
    /^Loading (?:CSS )?chunk [^\r\n]{1,160} failed\.\n\((error|timeout|missing): ([^\s)]+)\)$/.exec(
      error.value,
    );
  const turbopack = /^Failed to load chunk ([^\s]+)(?:\s|$)/.exec(error.value);
  const candidate = webpack?.[2] ?? turbopack?.[1];
  if (webpack?.[1]) tags["chunk_load_kind"] = webpack[1];
  if (!candidate) return tags;
  // Do not URL-normalize traversal or decode percent-encoded private content.
  const path = candidate.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/, 1)[0];
  if (path && assetPath.test(path)) tags["chunk_path"] = path;
  return tags;
}
