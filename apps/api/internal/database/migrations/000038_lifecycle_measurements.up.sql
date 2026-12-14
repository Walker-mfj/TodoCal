-- One private checkpoint per job. Only the completed sample is public.
CREATE TABLE lifecycle_measurements (
 job text PRIMARY KEY CHECK (job IN ('undo','sessions','receipts','tasks','outbox')),
 mode text NOT NULL, task_scope text NOT NULL, enabled_at timestamptz NOT NULL,
 started_at timestamptz NOT NULL, cutoff timestamptz NOT NULL,
 cursor text NOT NULL DEFAULT '',
 eligible bigint NOT NULL DEFAULT 0, blocked bigint NOT NULL DEFAULT 0,
 response_bytes bigint NOT NULL DEFAULT 0, oldest_age_seconds bigint NOT NULL DEFAULT 0,
 failures integer NOT NULL DEFAULT 0
);
