DROP FUNCTION lifecycle_add_counts(jsonb,jsonb);
ALTER TABLE lifecycle_daily DROP COLUMN last_cutoff, DROP COLUMN blocked_reasons, DROP COLUMN side_counts;
