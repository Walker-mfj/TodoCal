ALTER TABLE recurrence_series ADD COLUMN stop_undo_expires_at timestamptz;

-- Empty until the operator publishes the policy. A restart or repeated
-- publication must never move the grace period.
CREATE TABLE restore_policy (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    started_at timestamptz NOT NULL
);

CREATE FUNCTION publish_restore_policy() RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE
    published timestamptz;
BEGIN
    -- Serialize publication with stop writes so even empty legacy groups
    -- receive a full grace period. Run once after upgrading all writers.
    LOCK TABLE recurrence_series IN SHARE ROW EXCLUSIVE MODE;
    SELECT started_at INTO published FROM restore_policy;
    IF NOT FOUND THEN
        INSERT INTO restore_policy(started_at) VALUES (clock_timestamp())
        RETURNING started_at INTO published;
        UPDATE recurrence_series
           SET stop_undo_expires_at = published + interval '720 hours'
         WHERE stop_undo IS NOT NULL;
    END IF;
    RETURN published;
END;
$$;
