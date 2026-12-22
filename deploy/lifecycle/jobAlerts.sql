WITH samples AS (
  SELECT {{time}} AS time, dt AS stamp, label('lc_series') AS series,
         splitByChar('/', assumeNotNull(series))[1] AS job,
         splitByChar('/', assumeNotNull(series))[2] AS mode,
         maxMergeIf(value_max, name = 'lc_consecutive_failures') AS failures,
         maxMergeIf(value_max, name = 'lc_paused') AS paused,
         uniqExact(name) AS present
  FROM {{source}}
  WHERE dt BETWEEN {{start_time}} AND {{end_time}}
    AND name IN ('lc_health_signal','lc_paused','lc_consecutive_failures')
  GROUP BY time, stamp, series
  HAVING countIf(name = 'lc_health_signal') > 0
),
ranked AS (
  SELECT *, max(stamp) OVER (PARTITION BY time, job) AS latest
  FROM samples
),
current_modes AS (
  SELECT *, count(*) OVER (PARTITION BY time, job) AS mode_count
  FROM ranked WHERE stamp = latest
)
SELECT time, series, failures AS "Consecutive failures"
FROM current_modes
WHERE mode_count = 1 AND present = 3 AND paused = 0
  AND mode IN ('apply','dry_run')
ORDER BY time
