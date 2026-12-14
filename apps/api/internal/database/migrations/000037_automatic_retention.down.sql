UPDATE lifecycle_jobs SET canary_limit=canary_used WHERE automatic_day IS NOT NULL;
ALTER TABLE lifecycle_jobs DROP COLUMN automatic_day;
