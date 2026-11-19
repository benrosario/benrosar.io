CREATE TABLE sessions (
  session_id TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  landing_path TEXT NOT NULL,
  referrer_host TEXT NOT NULL,
  source TEXT NOT NULL,
  medium TEXT NOT NULL,
  campaign TEXT NOT NULL,
  content TEXT NOT NULL,
  channel TEXT NOT NULL,
  device TEXT NOT NULL
);
CREATE INDEX sessions_start ON sessions(started_at);
CREATE INDEX sessions_expiry ON sessions(last_activity_at);
CREATE TABLE events (
  event_id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  event_version INTEGER NOT NULL,
  event_name TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(session_id),
  page_view_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  site_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  release_id TEXT NOT NULL,
  path TEXT NOT NULL,
  project_id TEXT,
  properties TEXT NOT NULL CHECK(json_valid(properties))
);
CREATE INDEX events_session_time ON events(session_id, occurred_at, sequence);
CREATE INDEX events_name_time ON events(event_name, occurred_at);
CREATE TABLE daily_metrics (
  day TEXT NOT NULL,
  definition_version INTEGER NOT NULL,
  dimension TEXT NOT NULL,
  dimension_value TEXT NOT NULL,
  sessions INTEGER NOT NULL,
  engaged_sessions INTEGER NOT NULL,
  next_step_sessions INTEGER NOT NULL,
  resume_sessions INTEGER NOT NULL,
  email_sessions INTEGER NOT NULL,
  linkedin_sessions INTEGER NOT NULL,
  PRIMARY KEY(day, definition_version, dimension, dimension_value)
);
