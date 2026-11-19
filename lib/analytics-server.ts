import { env } from "./analytics-bindings";
import { ANALYTICS_ORIGIN, MAX_BODY, parseBatch } from "./analytics-schema.ts";
import { storeBatch } from "./analytics-store.ts";

export function analyticsEnabled(request: Request) {
  return new URL(request.url).origin === ANALYTICS_ORIGIN && env.ANALYTICS_ENABLED === "true" && !!env.PORTFOLIO_ANALYTICS;
}
export function publicAnalyticsConfig(request: Request) {
  const enabled = analyticsEnabled(request);
  const token = enabled && /^[a-f0-9]{32}$/.test(env.CF_WEB_ANALYTICS_TOKEN ?? "") ? env.CF_WEB_ANALYTICS_TOKEN : null;
  return { enabled, web_analytics_token: token };
}
const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function collectAnalytics(request: Request) {
  const db = env.PORTFOLIO_ANALYTICS;
  if (!analyticsEnabled(request) || !db) return reply(204);
  const sameOrigin = request.headers.get("origin") === ANALYTICS_ORIGIN;
  const fetchSite = request.headers.get("sec-fetch-site");
  const rejected = !sameOrigin || (fetchSite !== null && fetchSite !== "same-origin") ? 403 :
    !/^(application\/json|text\/plain)(?:;|$)/i.test(request.headers.get("content-type") ?? "") ? 415 : 0;
  let bytes = 0;
  let raw = "";
  try {
    const reader = request.body?.getReader();
    if (!reader) return reply(rejected || 400);
    const decoder = new TextDecoder();
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BODY) { await reader.cancel(); return reply(rejected || 413); }
      if (!rejected) raw += decoder.decode(part.value, { stream: true });
    }
    raw += decoder.decode();
  } catch { return reply(rejected || 400); }
  if (rejected) return reply(rejected);
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return reply(400); }
  try {
    if (!env.ANALYTICS_LIMIT) return reply(503);
    // IP is used transiently by the platform limiter, never stored in analytics.
    const { success } = await env.ANALYTICS_LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "unknown" });
    if (!success) return reply(429);
    const batch = parseBatch(value);
    if (!batch) return reply(400);
    await storeBatch(db, batch, env.CF_VERSION_METADATA?.id ?? "unknown");
    return reply(204);
  } catch {
    console.warn(JSON.stringify({ event: "analytics_write_failed" }));
    return reply(503);
  }
}

export async function recordDemoResult(request: Request, response: Response, startedAt: number) {
  const db = env.PORTFOLIO_ANALYTICS;
  if (!analyticsEnabled(request) || !db || request.headers.get("origin") !== ANALYTICS_ORIGIN) return;
  const context = request.headers.get("x-portfolio-analytics");
  if (!context || context.length > 4096) return;
  try {
    const data = JSON.parse(context);
    const now = Date.now();
    const batch = parseBatch(data, now);
    const attempt = batch?.events[0];
    if (!batch || batch.events.length !== 1 || attempt?.event_name !== "demo_request" || attempt.project_id !== "sierra-class-helper") return;
    // Inspect only our controlled response codes, never chat content or credentials.
    const result = await response.clone().json().catch(() => ({})) as { code?: string };
    const outcome = response.ok ? "success" : response.status === 401 ? "auth_rejected" :
      response.status === 429 ? (["demo_limit_reached", "demo_daily_limit_reached"].includes(result.code ?? "") ? "quota_blocked" : "rate_limited") :
      response.headers.get("x-demo-failure") === "timeout" ? "timeout" :
      response.status === 503 && result.code !== "attempt_uncertain" ? "unavailable" :
      [400, 413, 415, 422].includes(response.status) ? "invalid_request" : "upstream_failure";
    batch.events = [{ ...attempt, event_id: attempt.properties.request_id as string, event_name: "demo_result", occurred_at: now, properties: { request_id: attempt.properties.request_id, outcome, duration_ms: Math.min(120000, now - startedAt) } }];
    await storeBatch(db, batch, env.CF_VERSION_METADATA?.id ?? "unknown", now);
  } catch { console.warn(JSON.stringify({ event: "analytics_demo_write_failed" })); }
}
