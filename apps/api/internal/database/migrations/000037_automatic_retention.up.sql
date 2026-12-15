-- The leader allocates a bounded daily allowance once, even across restarts.
ALTER TABLE lifecycle_jobs ADD COLUMN automatic_day date;
