-- Better Stack logs. Select a single environment and use one-minute buckets.
-- Missing scheduler events must be monitored separately from stalled work.
SELECT {{time}} AS time, JSONExtractString(raw,'job') AS series,
       max(JSONExtractFloat(raw,'stalled')) AS "Stalled",
       max(JSONExtractFloat(raw,'reconciliation_stale')) AS "Reconciliation stale"
FROM {{source}}
WHERE dt BETWEEN {{start_time}} AND {{end_time}}
  AND JSONExtractString(raw,'environment') = 'production'
  AND JSONExtractString(raw,'event') = 'scheduler_health'
  AND JSONExtractString(raw,'job') IN ('focus','dispatch','horizon')
GROUP BY time, series
ORDER BY time
