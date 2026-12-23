-- A send must serialize with revocation, but not with credential rotation.
-- Use a distinct namespace from browser and endpoint advisory locks.
CREATE FUNCTION push_session_key(session_id uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT hashtextextended('push-session:' || session_id::text, 0)
$$;

CREATE FUNCTION guard_push_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(push_session_key(OLD.id));
 RETURN NEW;
END
$$;

CREATE TRIGGER guard_push_revocation BEFORE UPDATE OF revoked_at ON auth_sessions
 FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
 EXECUTE FUNCTION guard_push_revocation();
