-- Ordered session funnel. Require credential receipt before a submitted attempt,
-- then join the exact request to the server result and the displayed answer.
WITH opened AS (
  SELECT session_id, MIN(occurred_at) AS at FROM events
  WHERE event_name = 'demo_open' AND occurred_at >= (unixepoch('now') - 28 * 86400) * 1000 GROUP BY session_id
), authed AS (
  SELECT o.session_id, MIN(e.occurred_at) AS at FROM opened o JOIN events e USING(session_id)
  WHERE e.event_name = 'demo_auth_result' AND json_extract(e.properties,'$.outcome') = 'credential_received' AND e.occurred_at >= o.at GROUP BY o.session_id
), requested AS (
  SELECT a.session_id, e.occurred_at AS at, json_extract(e.properties,'$.request_id') AS request_id
  FROM authed a JOIN events e USING(session_id) WHERE e.event_name = 'demo_request' AND e.occurred_at >= a.at
), succeeded AS (
  SELECT r.* FROM requested r JOIN events e ON e.session_id = r.session_id AND json_extract(e.properties,'$.request_id') = r.request_id
  WHERE e.event_name = 'demo_result' AND json_extract(e.properties,'$.outcome') = 'success'
), rendered AS (
  SELECT s.* FROM succeeded s JOIN events e ON e.session_id = s.session_id AND json_extract(e.properties,'$.request_id') = s.request_id
  WHERE e.event_name = 'demo_answer_rendered' AND e.occurred_at >= s.at
)
SELECT (SELECT COUNT(*) FROM opened) AS opened_sessions,
  (SELECT COUNT(*) FROM authed) AS credential_received_sessions,
  (SELECT COUNT(DISTINCT session_id) FROM requested) AS submitted_sessions,
  (SELECT COUNT(DISTINCT session_id) FROM succeeded) AS server_success_sessions,
  (SELECT COUNT(DISTINCT session_id) FROM rendered) AS answer_displayed_sessions;

SELECT json_extract(properties,'$.outcome') AS outcome, COUNT(*) AS requests,
  ROUND(AVG(json_extract(properties,'$.duration_ms'))) AS average_duration_ms
FROM events WHERE event_name = 'demo_result' AND occurred_at >= (unixepoch('now') - 28 * 86400) * 1000
GROUP BY outcome ORDER BY requests DESC;
