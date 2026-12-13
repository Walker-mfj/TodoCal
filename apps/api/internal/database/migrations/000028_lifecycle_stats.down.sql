ALTER TABLE lifecycle_daily DROP COLUMN measured_blocked;
ALTER TABLE notification_maintenance
 DROP COLUMN enabled_at,
 DROP COLUMN last_success_at,
 DROP COLUMN consecutive_failures,
 DROP COLUMN run_deleted,
 DROP COLUMN duration_ms,
 DROP COLUMN batch_count;
