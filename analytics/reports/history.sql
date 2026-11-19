-- Daily session cohorts are additive across dates; these are not unique people.
SELECT day, sessions AS observed_sessions, engaged_sessions, next_step_sessions,
  resume_sessions, email_sessions, linkedin_sessions,
  ROUND(100.0 * next_step_sessions / NULLIF(sessions,0),1) AS next_step_rate_percent
FROM daily_metrics WHERE definition_version = 1 AND dimension = 'all'
ORDER BY day DESC LIMIT 730;
