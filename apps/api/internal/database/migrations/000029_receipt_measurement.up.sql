ALTER TABLE lifecycle_daily
    ADD COLUMN response_bytes bigint CHECK (response_bytes >= 0),
    ADD COLUMN oldest_age_seconds bigint CHECK (oldest_age_seconds >= 0);
