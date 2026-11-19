SELECT json_extract(properties,'$.destination_id') AS destination,
  json_extract(properties,'$.placement') AS placement,
  COUNT(DISTINCT session_id) AS action_sessions, COUNT(*) AS clicks
FROM events WHERE event_name = 'link_click' AND occurred_at >= (unixepoch('now') - 28 * 86400) * 1000
GROUP BY destination, placement ORDER BY action_sessions DESC;
