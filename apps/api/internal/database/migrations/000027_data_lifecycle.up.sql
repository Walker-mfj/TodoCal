CREATE TABLE lifecycle_jobs (
    job text PRIMARY KEY CHECK (job IN ('undo','sessions','receipts','tasks')),
    mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off','dry_run','apply')),
    enabled_at timestamptz,
    next_run_at timestamptz NOT NULL DEFAULT now(),
    last_attempt_at timestamptz,
    last_success_at timestamptz,
    last_apply_at timestamptz,
    consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    cursor text NOT NULL DEFAULT '',
    run_started_at timestamptz,
    run_cutoff timestamptz,
    scanned bigint NOT NULL DEFAULT 0 CHECK (scanned >= 0),
    eligible bigint NOT NULL DEFAULT 0 CHECK (eligible >= 0),
    deleted bigint NOT NULL DEFAULT 0 CHECK (deleted >= 0),
    blocked bigint NOT NULL DEFAULT 0 CHECK (blocked >= 0),
    duration_ms bigint NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
    batch_count bigint NOT NULL DEFAULT 0 CHECK (batch_count >= 0),
    canary_limit bigint NOT NULL DEFAULT 0,
    canary_used bigint NOT NULL DEFAULT 0 CHECK (canary_used BETWEEN 0 AND canary_limit),
    task_scope text NOT NULL DEFAULT 'unscheduled' CHECK (task_scope IN ('unscheduled','settled','recurring'))
);

INSERT INTO lifecycle_jobs(job) VALUES ('undo'), ('sessions'), ('receipts'), ('tasks')
ON CONFLICT (job) DO NOTHING;

-- A mode change starts a fresh scan. The apply watermark, scope and
-- cumulative canary budget survive all restarts and mode changes.
CREATE FUNCTION lifecycle_reset_run() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.enabled_at := CASE WHEN NEW.mode <> 'off' THEN now() END;
    NEW.next_run_at := now();
    NEW.last_attempt_at := NULL;
    NEW.last_success_at := NULL;
    NEW.consecutive_failures := 0;
    NEW.cursor := '';
    NEW.run_started_at := NULL;
    NEW.run_cutoff := NULL;
    NEW.scanned := 0;
    NEW.eligible := 0;
    NEW.deleted := 0;
    NEW.blocked := 0;
    NEW.duration_ms := 0;
    NEW.batch_count := 0;
    RETURN NEW;
END;
$$;

CREATE TRIGGER lifecycle_mode_change BEFORE UPDATE OF mode ON lifecycle_jobs
FOR EACH ROW WHEN (OLD.mode IS DISTINCT FROM NEW.mode) EXECUTE FUNCTION lifecycle_reset_run();

CREATE TABLE lifecycle_daily (
    day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
    job text NOT NULL CHECK (job IN ('undo','sessions','receipts','tasks','outbox')),
    mode text NOT NULL CHECK (mode IN ('dry_run','apply')),
    scanned bigint NOT NULL DEFAULT 0 CHECK (scanned >= 0),
    eligible bigint NOT NULL DEFAULT 0 CHECK (eligible >= 0),
    deleted bigint NOT NULL DEFAULT 0 CHECK (deleted >= 0),
    blocked bigint NOT NULL DEFAULT 0 CHECK (blocked >= 0),
    duration_ms bigint NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
    batch_count bigint NOT NULL DEFAULT 0 CHECK (batch_count >= 0),
    backlog bigint CHECK (backlog >= 0),
    measured_at timestamptz,
    complete boolean NOT NULL DEFAULT false,
    PRIMARY KEY (day,job,mode)
);

CREATE FUNCTION lifecycle_prune_daily() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM lifecycle_daily WHERE day <= NEW.day - 35;
    RETURN NULL;
END;
$$;

CREATE TRIGGER lifecycle_new_day AFTER INSERT ON lifecycle_daily
FOR EACH ROW EXECUTE FUNCTION lifecycle_prune_daily();
