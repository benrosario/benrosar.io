import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
import { parseBatch, destinationForHref } from "../lib/analytics-schema.ts";
import { storeBatch, maintainAnalytics } from "../lib/analytics-store.ts";

const cloudflare = {};
globalThis.__portfolioTestEnv = cloudflare;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./analytics-bindings") return { url: "data:text/javascript,export const env = globalThis.__portfolioTestEnv;", shortCircuit: true };
  return next(specifier, context);
} });
const { collectAnalytics, publicAnalyticsConfig, recordDemoResult } = await import("../lib/analytics-server.ts");

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys=ON");
  sqlite.exec(readFileSync(new URL("../analytics/migrations/0001_portfolio.sql", import.meta.url), "utf8"));
  const db = {
    prepare(sql) { return { sql, values: [], bind(...values) { return { sql, values }; }, async all() { return { results: sqlite.prepare(sql).all() }; } }; },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try { const results = statements.map(({sql, values}) => sqlite.prepare(sql).run(...values)); sqlite.exec("COMMIT"); return results; }
      catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    },
  };
  return { sqlite, db };
}
function fixture(now = Date.now()) {
  const session_id = crypto.randomUUID();
  return {
    session: { session_id, started_at: now - 5000, landing_path: "/", acquisition: { referrer_host: "www.linkedin.com", source: "linkedin", medium: "social", campaign: "portfolio", content: "profile", channel: "campaign", device: "desktop" } },
    events: [{ schema_version: 1, event_version: 1, event_id: crypto.randomUUID(), event_name: "page_view", occurred_at: now - 4000, session_id, page_view_id: crypto.randomUUID(), sequence: 1, path: "/", project_id: null, properties: { page_type: "home" } }],
  };
}
function add(batch, name, properties, project_id = null) {
  const event = { ...batch.events[0], event_id: crypto.randomUUID(), event_name: name, occurred_at: batch.events.at(-1).occurred_at + 1, sequence: batch.events.length + 1, project_id, properties };
  batch.events.push(event); return event;
}
const post = (batch, headers = {}) => new Request("https://benrosar.io/api/analytics", { method: "POST", headers: { origin: "https://benrosar.io", "content-type": "application/json", ...headers }, body: typeof batch === "string" ? batch : JSON.stringify(batch) });

test("schema rejects unknown events, private properties, stale times, and browser-forged server outcomes", () => {
  assert.ok(parseBatch(fixture()));
  for (const mutate of [
    b => b.events[0].event_name = "arbitrary",
    b => b.events[0].properties.email = "private@example.test",
    b => b.events[0].path = "/?email=private",
    b => b.events[0].schema_version = 2,
    b => b.events[0].project_id = "unknown-project",
    b => b.session.started_at -= 86400000,
    b => b.events[0].occurred_at = Date.now() + 3600000,
    b => b.events[0].session_id = crypto.randomUUID(),
    b => { b.events[0].event_name = "demo_result"; b.events[0].properties = { request_id: crypto.randomUUID(), outcome: "success", duration_ms: 100 }; },
  ]) { const b = fixture(); mutate(b); assert.equal(parseBatch(b), null); }
  const b = fixture(); b.session.acquisition.private = "secret"; b.events[0].token = "secret";
  assert.ok(!JSON.stringify(parseBatch(b)).includes("secret"));
});

test("only explicitly known destinations enter the event contract", () => {
  assert.equal(destinationForHref("/resume.pdf").destination_id, "resume");
  assert.equal(destinationForHref("https://github.com/benrosario/sierra-class-helper").project_id, "sierra-class-helper");
  assert.equal(destinationForHref("https://practice.benrosar.io/").project_id, "practice-61a");
  assert.equal(destinationForHref("https://61b.benrosar.io/").project_id, "practice-61b");
  assert.equal(destinationForHref("mailto:someone-else@example.test"), null);
  assert.equal(destinationForHref("https://example.test/?token=secret"), null);
});

test("D1 writes deduplicate retries and next-step reports count sessions once", async () => {
  const { sqlite, db } = database();
  try {
    const b = fixture();
    add(b, "project_engaged", { reason: "panel_select" }, "sierra-class-helper");
    add(b, "link_click", { destination_id: "resume", placement: "header", interaction: "pointer" });
    add(b, "link_click", { destination_id: "email", placement: "header", interaction: "keyboard" });
    await storeBatch(db, b, "test-release"); await storeBatch(db, b, "test-release");
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get().n, 4);
    await maintainAnalytics(db); await maintainAnalytics(db);
    const today = new Date().toISOString().slice(0,10);
    const report = sqlite.prepare("SELECT * FROM daily_metrics WHERE day=? AND dimension='all'").get(today);
    assert.equal(report.sessions, 1); assert.equal(report.next_step_sessions, 1);
    assert.equal(report.resume_sessions, 1); assert.equal(report.email_sessions, 1);
    assert.equal(report.engaged_sessions, 1);
    for (const name of ["overview", "projects", "placements", "history"]) {
      assert.doesNotThrow(() => sqlite.prepare(readFileSync(new URL(`../analytics/reports/${name}.sql`, import.meta.url), "utf8")).all());
    }
  } finally { sqlite.close(); }
});

test("rollups handle empty days and retention removes raw sessions/events, preserving summaries", async () => {
  const {sqlite, db} = database();
  try {
    const now = Date.now(); const old = fixture(now - 91 * 86400000);
    await storeBatch(db, old, "old-release", now - 91 * 86400000);
    sqlite.prepare("INSERT INTO daily_metrics VALUES (?,1,'all','all',1,0,0,0,0,0)").run(new Date(now - 91 * 86400000).toISOString().slice(0,10));
    await maintainAnalytics(db, now);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get().n, 0);
    assert.equal(sqlite.prepare("SELECT SUM(sessions) AS n FROM daily_metrics").get().n, 1);
  } finally { sqlite.close(); }
});

test("maintenance backfills missing project cohorts before deleting expired raw records", async () => {
  const {sqlite,db}=database();
  try {
    const now=Date.now(), b=fixture(now-91*86400000);
    add(b,"project_engaged",{reason:"panel_select"},"sierra-class-helper");
    add(b,"link_click",{destination_id:"email",placement:"header",interaction:"pointer"});
    await storeBatch(db,b,"release",now-91*86400000);
    await maintainAnalytics(db,now);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get().n,0);
    const row=sqlite.prepare("SELECT * FROM daily_metrics WHERE dimension='project'").get();
    assert.equal(row.dimension_value,"sierra-class-helper");
    assert.equal(row.engaged_sessions,1); assert.equal(row.next_step_sessions,1);
  } finally {sqlite.close();}
});

test("collector validates origin, payloads, limits, and production gating with real SQL storage", async () => {
  const {sqlite, db} = database();
  Object.assign(cloudflare, { ANALYTICS_ENABLED: "true", PORTFOLIO_ANALYTICS: db, CF_VERSION_METADATA: { id: "release" }, CF_WEB_ANALYTICS_TOKEN: "", ANALYTICS_LIMIT: { limit: async () => ({success: true}) } });
  try {
    assert.deepEqual(publicAnalyticsConfig(new Request("https://preview.workers.dev/")), { enabled: false, web_analytics_token: null });
    assert.equal((await collectAnalytics(post(fixture(), { origin: "https://evil.test" }))).status, 403);
    assert.equal((await collectAnalytics(post(fixture(), { origin: "null" }))).status, 403);
    assert.equal((await collectAnalytics(post(fixture(), { "sec-fetch-site": "cross-site" }))).status, 403);
    assert.equal((await collectAnalytics(post("{invalid"))).status, 400);
    assert.equal((await collectAnalytics(post(fixture(), { "content-type": "text/html" }))).status, 415);
    assert.equal((await collectAnalytics(post("x".repeat(32769)))).status, 413);
    const b = fixture(); assert.equal((await collectAnalytics(post(b))).status, 204);
    assert.equal((await collectAnalytics(post(b))).status, 204);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get().n, 1);
    cloudflare.ANALYTICS_LIMIT.limit = async () => ({ success: false });
    assert.equal((await collectAnalytics(post(fixture()))).status, 429);
  } finally { sqlite.close(); }
});

test("server demo outcomes correlate requests without recording messages or credentials", async () => {
  const {sqlite, db} = database();
  Object.assign(cloudflare, { ANALYTICS_ENABLED: "true", PORTFOLIO_ANALYTICS: db, CF_VERSION_METADATA: { id: "release" } });
  try {
    const b = fixture(); const requestId = crypto.randomUUID();
    add(b, "demo_open", {}, "sierra-class-helper");
    add(b, "demo_auth_result", { outcome: "credential_received" }, "sierra-class-helper");
    const attempt = add(b, "demo_request", { request_id: requestId }, "sierra-class-helper");
    await storeBatch(db, b, "release");
    const request = new Request("https://benrosar.io/api/chat", { method: "POST", headers: { origin: "https://benrosar.io", "x-portfolio-analytics": JSON.stringify({ session: b.session, events: [attempt] }), Authorization: "Bearer private-token" }, body: JSON.stringify({ message: "private question" }) });
    const response = Response.json({ response: "private answer" });
    await recordDemoResult(request, response, Date.now() - 100);
    await recordDemoResult(request, response, Date.now() - 100);
    add(b, "demo_answer_rendered", {request_id: requestId}, "sierra-class-helper");
    await storeBatch(db, b, "release");
    const rows = sqlite.prepare("SELECT * FROM events WHERE event_name='demo_result'").all();
    assert.equal(rows.length, 1); assert.equal(JSON.parse(rows[0].properties).outcome, "success");
    assert.ok(!JSON.stringify(rows).includes("private"));
    const sql = readFileSync(new URL("../analytics/reports/demo.sql", import.meta.url), "utf8").split(";\n");
    const funnel = sqlite.prepare(sql[0]).get();
    assert.equal(funnel.opened_sessions, 1); assert.equal(funnel.server_success_sessions, 1);
    assert.equal(funnel.answer_displayed_sessions, 1);
  } finally { sqlite.close(); }
});
