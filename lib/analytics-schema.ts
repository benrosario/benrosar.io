import { practiceSite, profile, projects } from "./content.ts";

export const ANALYTICS_ORIGIN = "https://benrosar.io";
export const SESSION_TIMEOUT = 30 * 60 * 1000;
export const MAX_BATCH = 25;
export const MAX_BODY = 32768;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const DESTINATIONS = ["resume", "email", "linkedin", "github", "project_repository", "project_evidence", "project_site", "case_study"] as const;
export const NEXT_STEPS = ["resume", "email", "linkedin"] as const;
export const projectIds = [...projects.map((p) => p.slug), "practice-61a", "practice-61b"];
export type EventName = "page_view" | "panel_view" | "panel_select" | "project_engaged" | "link_click" | "demo_open" | "demo_auth_result" | "demo_request" | "demo_result" | "demo_answer_rendered";
export type Properties = Record<string, string | number>;
export type Acquisition = { referrer_host: string; source: string; medium: string; campaign: string; content: string; channel: string; device: string };
export type AnalyticsSession = { session_id: string; started_at: number; landing_path: string; acquisition: Acquisition };
export type AnalyticsEvent = {
  schema_version: 1; event_version: 1; event_id: string; event_name: EventName;
  occurred_at: number; session_id: string; page_view_id: string; sequence: number;
  path: string; project_id: string | null; properties: Properties;
};
export type AnalyticsBatch = { session: AnalyticsSession; events: AnalyticsEvent[] };

export function normalizedPath(path: string): string | null {
  if (path === "/") return path;
  return projects.some((p) => path === `/projects/${p.slug}`) ? path : null;
}
export function projectForPath(path: string): string | null {
  return projects.find((p) => path === `/projects/${p.slug}`)?.slug ?? null;
}
export function destinationForHref(href: string): { destination_id: string; project_id: string | null } | null {
  let url: URL;
  try { url = new URL(href, ANALYTICS_ORIGIN); } catch { return null; }
  const exact = url.href;
  for (const [target, destination_id] of [[profile.resume, "resume"], [`mailto:${profile.email}`, "email"], [profile.linkedin, "linkedin"], [profile.github, "github"]]) {
    if (exact === new URL(target, ANALYTICS_ORIGIN).href) return { destination_id, project_id: null };
  }
  for (const p of projects) {
    if (exact === p.repo) return { destination_id: "project_repository", project_id: p.slug };
    if (p.evidence.some((e) => e.url === exact)) return { destination_id: "project_evidence", project_id: p.slug };
    if (url.origin === ANALYTICS_ORIGIN && url.pathname === `/projects/${p.slug}`) return { destination_id: "case_study", project_id: p.slug };
  }
  if (exact === practiceSite.url) return { destination_id: "project_site", project_id: "practice-61a" };
  if (exact === practiceSite.siblingUrl) return { destination_id: "project_site", project_id: "practice-61b" };
  return null;
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const oneOf = (value: unknown, values: readonly string[]) => typeof value === "string" && values.includes(value);
const boundedNumber = (v: unknown, max: number) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const label = (v: unknown) => typeof v === "string" && /^(?:[a-z0-9][a-z0-9_-]{0,63})?$/.test(v);

export function validProperties(name: EventName, p: unknown, server = false): p is Properties {
  if (!record(p)) return false;
  let keys: string[] = [];
  let valid = false;
  switch (name) {
    case "page_view": keys = ["page_type"]; valid = oneOf(p.page_type, ["home", "case_study"]); break;
    case "panel_view": keys = ["panel_id", "selection_origin"]; valid = label(p.panel_id) && oneOf(p.selection_origin, ["initial", "automatic", "user"]); break;
    case "panel_select": keys = ["panel_id", "interaction"]; valid = label(p.panel_id) && oneOf(p.interaction, ["pointer", "keyboard"]); break;
    case "project_engaged": keys = ["reason"]; valid = oneOf(p.reason, ["panel_select", "case_study", "link", "demo"]); break;
    case "link_click": keys = ["destination_id", "placement", "interaction"]; valid = oneOf(p.destination_id, DESTINATIONS) && oneOf(p.placement, ["header", "footer", "project_panel", "case_study", "other"]) && oneOf(p.interaction, ["pointer", "keyboard"]); break;
    case "demo_open": keys = []; valid = true; break;
    case "demo_auth_result": keys = ["outcome"]; valid = oneOf(p.outcome, ["credential_received", "load_failure"]); break;
    case "demo_request": case "demo_answer_rendered": keys = ["request_id"]; valid = typeof p.request_id === "string" && UUID.test(p.request_id); break;
    case "demo_result": keys = ["request_id", "outcome", "duration_ms"]; valid = server && typeof p.request_id === "string" && UUID.test(p.request_id) && oneOf(p.outcome, ["success", "quota_blocked", "auth_rejected", "rate_limited", "timeout", "upstream_failure", "invalid_request", "unavailable"]) && boundedNumber(p.duration_ms, 120000); break;
    default: return false;
  }
  return valid && Object.keys(p).length === keys.length && keys.every((key) => Object.hasOwn(p, key));
}

export function parseBatch(value: unknown, now = Date.now(), server = false): AnalyticsBatch | null {
  if (!record(value) || !record(value.session) || !Array.isArray(value.events) || !value.events.length || value.events.length > MAX_BATCH) return null;
  const s = value.session;
  if (typeof s.session_id !== "string" || !UUID.test(s.session_id) || typeof s.started_at !== "number" || !Number.isInteger(s.started_at) || s.started_at < now - 86400000 || s.started_at > now + 300000 || typeof s.landing_path !== "string" || !normalizedPath(s.landing_path) || !record(s.acquisition)) return null;
  const a = s.acquisition;
  if (![a.source, a.medium, a.campaign, a.content].every(label) || typeof a.referrer_host !== "string" || !/^(?:[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)?$/.test(a.referrer_host) || !oneOf(a.channel, ["campaign", "linkedin", "github", "search", "practice", "referral", "direct_unknown"]) || !oneOf(a.device, ["mobile", "tablet", "desktop"])) return null;
  const events: AnalyticsEvent[] = [];
  for (const e of value.events) {
    if (!record(e) || e.schema_version !== 1 || e.event_version !== 1 || typeof e.event_id !== "string" || !UUID.test(e.event_id) || e.session_id !== s.session_id || typeof e.page_view_id !== "string" || !UUID.test(e.page_view_id) || !boundedNumber(e.sequence, 1000000) || typeof e.path !== "string" || !normalizedPath(e.path) || (e.project_id !== null && !oneOf(e.project_id, projectIds)) || typeof e.event_name !== "string" || !validProperties(e.event_name as EventName, e.properties, server) || typeof e.occurred_at !== "number" || !Number.isInteger(e.occurred_at) || e.occurred_at < s.started_at || e.occurred_at > now + 300000 || e.occurred_at < now - 86400000) return null;
    if ((e.event_name === "project_engaged" || e.event_name.startsWith("demo_")) && !e.project_id) return null;
    // Rebuild the envelope so extra fields can never enter storage.
    events.push({ schema_version: 1, event_version: 1, event_id: e.event_id, event_name: e.event_name as EventName, occurred_at: e.occurred_at, session_id: s.session_id, page_view_id: e.page_view_id, sequence: e.sequence as number, path: e.path, project_id: e.project_id as string | null, properties: e.properties as Properties });
  }
  return { session: { session_id: s.session_id, started_at: s.started_at, landing_path: s.landing_path, acquisition: { referrer_host: a.referrer_host, source: a.source as string, medium: a.medium as string, campaign: a.campaign as string, content: a.content as string, channel: a.channel as string, device: a.device as string } }, events };
}
