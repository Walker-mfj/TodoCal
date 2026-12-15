-- Keep outbox's existing deadline and lock. Preserve in-progress totals
-- across restarts even when a run spans UTC midnight.
ALTER TABLE notification_maintenance
 ADD COLUMN enabled_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN last_success_at timestamptz,
 ADD COLUMN consecutive_failures integer NOT NULL DEFAULT 0,
 ADD COLUMN run_deleted bigint NOT NULL DEFAULT 0,
 ADD COLUMN duration_ms bigint NOT NULL DEFAULT 0,
 ADD COLUMN batch_count bigint NOT NULL DEFAULT 0;

-- Daily activity and the last complete scan can cover different intervals.
ALTER TABLE lifecycle_daily ADD COLUMN measured_blocked bigint CHECK (measured_blocked >= 0);
