-- Session-start cohorts, rolling 28 days. Counts are observed sessions, not people.
WITH facts AS (
  SELECT s.session_id, s.channel, s.source, s.medium, s.campaign, s.device,
    MAX(e.event_name = 'project_engaged') AS engaged,
    MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') IN ('resume','email','linkedin')) AS next_step,
    MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') = 'resume') AS resume,
    MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') = 'email') AS email,
    MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') = 'linkedin') AS linkedin
  FROM sessions s JOIN events e USING(session_id)
  WHERE s.started_at >= (unixepoch('now') - 28 * 86400) * 1000
  GROUP BY s.session_id
)
SELECT channel, source, medium, campaign, COUNT(*) AS observed_sessions,
  SUM(engaged) AS engaged_sessions, SUM(next_step) AS next_step_sessions,
  SUM(resume) AS resume_sessions, SUM(email) AS email_sessions, SUM(linkedin) AS linkedin_sessions,
  ROUND(100.0 * SUM(next_step) / NULLIF(COUNT(*),0), 1) AS next_step_rate_percent
FROM facts GROUP BY channel, source, medium, campaign ORDER BY observed_sessions DESC;
