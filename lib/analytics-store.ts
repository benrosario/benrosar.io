import type { AnalyticsBatch } from "./analytics-schema.ts";

export async function storeBatch(db: D1Database, batch: AnalyticsBatch, release: string, now = Date.now()) {
  const s = batch.session;
  const a = s.acquisition;
  const statements = [db.prepare(`INSERT INTO sessions
    (session_id, started_at, last_activity_at, landing_path, referrer_host, source, medium, campaign, content, channel, device)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET last_activity_at = MAX(last_activity_at, excluded.last_activity_at)`)
    .bind(s.session_id, s.started_at, Math.max(...batch.events.map((e) => e.occurred_at)), s.landing_path, a.referrer_host, a.source, a.medium, a.campaign, a.content, a.channel, a.device)];
  for (const e of batch.events) statements.push(db.prepare(`INSERT INTO events
    (event_id, schema_version, event_version, event_name, occurred_at, received_at, session_id, page_view_id, sequence,
     site_id, environment, release_id, path, project_id, properties)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'portfolio', 'production', ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`)
    .bind(e.event_id, e.schema_version, e.event_version, e.event_name, e.occurred_at, now, e.session_id, e.page_view_id, e.sequence, release, e.path, e.project_id, JSON.stringify(e.properties)));
  await db.batch(statements);
}

export function summaryStatements(db: D1Database, day: string) {
  // Cohort by session start, not event day; retain denominators and never sum daily unique people.
  return [db.prepare("DELETE FROM daily_metrics WHERE day = ? AND definition_version = 1").bind(day),
    db.prepare(`INSERT INTO daily_metrics (day, definition_version, dimension, dimension_value, sessions, engaged_sessions, next_step_sessions, resume_sessions, email_sessions, linkedin_sessions)
      WITH facts AS (
        SELECT s.session_id, s.channel, MAX(e.event_name = 'project_engaged') AS engaged,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties, '$.destination_id') IN ('resume','email','linkedin')) AS next_step,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties, '$.destination_id') = 'resume') AS resume,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties, '$.destination_id') = 'email') AS email,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties, '$.destination_id') = 'linkedin') AS linkedin
        FROM sessions s JOIN events e USING (session_id)
        WHERE s.started_at >= unixepoch(?) * 1000 AND s.started_at < (unixepoch(?) + 86400) * 1000
        GROUP BY s.session_id
      )
      SELECT ?, 1, 'all', 'all', COUNT(*), COALESCE(SUM(engaged),0), COALESCE(SUM(next_step),0), COALESCE(SUM(resume),0), COALESCE(SUM(email),0), COALESCE(SUM(linkedin),0) FROM facts
      UNION ALL
      SELECT ?, 1, 'channel', channel, COUNT(*), SUM(engaged), SUM(next_step), SUM(resume), SUM(email), SUM(linkedin) FROM facts GROUP BY channel`)
      .bind(day, day, day, day),
    db.prepare(`INSERT INTO daily_metrics (day, definition_version, dimension, dimension_value, sessions, engaged_sessions, next_step_sessions, resume_sessions, email_sessions, linkedin_sessions)
      WITH engagement AS (
        SELECT e.session_id, e.project_id, MIN(e.occurred_at) AS first_engaged
        FROM events e JOIN sessions s USING(session_id)
        WHERE e.event_name = 'project_engaged' AND s.started_at >= unixepoch(?) * 1000 AND s.started_at < (unixepoch(?) + 86400) * 1000
        GROUP BY e.session_id, e.project_id
      ), facts AS (
        SELECT g.session_id, g.project_id,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') IN ('resume','email','linkedin')) AS next_step,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') = 'resume') AS resume,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') = 'email') AS email,
          MAX(e.event_name = 'link_click' AND json_extract(e.properties,'$.destination_id') = 'linkedin') AS linkedin
        FROM engagement g LEFT JOIN events e ON e.session_id = g.session_id AND e.occurred_at >= g.first_engaged
        GROUP BY g.session_id, g.project_id
      )
      SELECT ?, 1, 'project', project_id, COUNT(*), COUNT(*), COALESCE(SUM(next_step),0), COALESCE(SUM(resume),0), COALESCE(SUM(email),0), COALESCE(SUM(linkedin),0)
      FROM facts GROUP BY project_id`).bind(day, day, day)];
}

export async function maintainAnalytics(db: D1Database, now = Date.now()) {
  const days = new Set(Array.from({ length: 4 }, (_, offset) => new Date(now - offset * 86400000).toISOString().slice(0, 10)));
  // Catch up after scheduler downtime, including a final rollup before raw data expires.
  const missing = await db.prepare(`SELECT DISTINCT date(started_at / 1000, 'unixepoch') AS day FROM sessions
    WHERE NOT EXISTS (SELECT 1 FROM daily_metrics d WHERE d.day = date(sessions.started_at / 1000, 'unixepoch') AND d.dimension = 'all' AND d.definition_version = 1)`)
    .all<{ day: string }>();
  for (const row of missing.results) days.add(row.day);
  for (const day of days) {
    await db.batch(summaryStatements(db, day));
  }
  // Sessions are the deletion unit, preserving event/session referential integrity.
  await db.batch([
    db.prepare("DELETE FROM events WHERE session_id IN (SELECT session_id FROM sessions WHERE last_activity_at < ?)").bind(now - 90 * 86400000),
    db.prepare("DELETE FROM sessions WHERE last_activity_at < ?").bind(now - 90 * 86400000),
    db.prepare("DELETE FROM daily_metrics WHERE day < date(?, '-24 months')").bind(new Date(now).toISOString()),
  ]);
}
