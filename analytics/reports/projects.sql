-- Attribution means an action followed project engagement in the same session.
-- A session may explore multiple projects, so project rows are not additive.
WITH engagement AS (
  SELECT session_id, project_id, MIN(occurred_at) AS first_engaged
  FROM events WHERE event_name = 'project_engaged' AND occurred_at >= (unixepoch('now') - 28 * 86400) * 1000
  GROUP BY session_id, project_id
), facts AS (
  SELECT g.session_id, g.project_id,
    MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') IN ('resume','email','linkedin')) AS next_step,
    MAX(e.event_name = 'link_click' AND e.project_id = g.project_id AND json_extract(e.properties,'$.destination_id') = 'project_repository') AS repository,
    MAX(e.event_name = 'link_click' AND e.project_id = g.project_id AND json_extract(e.properties,'$.destination_id') = 'project_evidence') AS evidence,
    MAX(e.event_name = 'link_click' AND e.project_id = g.project_id AND json_extract(e.properties,'$.destination_id') = 'project_site') AS deployed_site
  FROM engagement g LEFT JOIN events e ON e.session_id = g.session_id AND e.occurred_at >= g.first_engaged
  GROUP BY g.session_id, g.project_id
)
SELECT project_id, COUNT(*) AS engaged_sessions, SUM(COALESCE(repository,0)) AS repository_sessions,
  SUM(COALESCE(evidence,0)) AS evidence_sessions, SUM(COALESCE(deployed_site,0)) AS deployed_site_sessions,
  SUM(COALESCE(next_step,0)) AS subsequent_next_step_sessions,
  ROUND(100.0 * SUM(COALESCE(next_step,0))/COUNT(*),1) AS subsequent_next_step_rate_percent
FROM facts GROUP BY project_id ORDER BY engaged_sessions DESC;
