ALTER TABLE lifecycle_daily
 ADD COLUMN last_cutoff timestamptz,
 ADD COLUMN blocked_reasons jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN side_counts jsonb NOT NULL DEFAULT '{}';

CREATE FUNCTION lifecycle_add_counts(a jsonb, b jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT coalesce(jsonb_object_agg(key,total),'{}'::jsonb)
 FROM (
   SELECT key,sum(value::bigint) AS total
   FROM (SELECT * FROM jsonb_each_text(a) UNION ALL SELECT * FROM jsonb_each_text(b)) entries
   GROUP BY key
 ) totals
$$;
