import {
  ANALYTICS_ORIGIN, SESSION_TIMEOUT, MAX_BATCH, destinationForHref, normalizedPath, projectForPath,
  type Acquisition, type AnalyticsBatch, type AnalyticsEvent, type AnalyticsSession, type EventName, type Properties,
} from "./analytics-schema.ts";

const STORAGE_KEY = "portfolio-analytics-session-v1";
type SessionState = AnalyticsSession & { last_activity_at: number; sequence: number };
let enabled = false;
let session: SessionState | null = null;
let path = "";
let pageViewId = "";
let queue: AnalyticsBatch[] = [];
let sending = false;
const engaged = new Set<string>();
const impressions = new Set<string>();
export const trackingReady = () => enabled && analyticsAllowed();

export function analyticsAllowed() {
  if (typeof window === "undefined" || location.origin !== ANALYTICS_ORIGIN) return false;
  if (navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return false;
  try { if (localStorage.getItem("portfolio-analytics-disabled") === "1") return false; } catch { /* Storage is optional. */ }
  return true;
}
const label = (v: string | null) => v && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(v) ? v : "";
export function acquisitionFrom(url: URL, referrer: string, width: number): Acquisition {
  let host = "";
  try { const u = new URL(referrer); if (u.origin !== url.origin && ["http:", "https:"].includes(u.protocol)) host = u.hostname; } catch { /* Direct/unknown. */ }
  const source = label(url.searchParams.get("utm_source"));
  const medium = label(url.searchParams.get("utm_medium"));
  const campaign = label(url.searchParams.get("utm_campaign"));
  const content = label(url.searchParams.get("utm_content"));
  const matches = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const channel = source || medium || campaign ? "campaign" : matches("linkedin.com") ? "linkedin" : matches("github.com") ? "github" :
    ["google.com", "bing.com", "duckduckgo.com", "search.yahoo.com"].some(matches) ? "search" :
    ["practice.benrosar.io", "61b.benrosar.io"].includes(host) ? "practice" : host ? "referral" : "direct_unknown";
  return { referrer_host: host, source, medium, campaign, content, channel, device: width < 768 ? "mobile" : width < 1024 ? "tablet" : "desktop" };
}
function persist() { try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session)); } catch { /* Memory-only fallback. */ } }
function ensureSession(now = Date.now()) {
  if (!session) {
    try {
      const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
      if (stored && typeof stored.session_id === "string" && typeof stored.started_at === "number" && typeof stored.last_activity_at === "number" && typeof stored.sequence === "number" && stored.acquisition && normalizedPath(stored.landing_path)) session = stored;
    } catch { /* No valid stored session. */ }
  }
  const renewed = !session || now - session.last_activity_at >= SESSION_TIMEOUT || now - session.started_at >= 23 * 60 * 60 * 1000 || session.last_activity_at > now;
  if (renewed) {
    session = { session_id: crypto.randomUUID(), started_at: now, last_activity_at: now, sequence: 0, landing_path: normalizedPath(location.pathname) ?? "/", acquisition: acquisitionFrom(new URL(location.href), document.referrer, innerWidth) };
    engaged.clear(); impressions.clear(); pageViewId = "";
  }
  session!.last_activity_at = now;
  persist();
  return renewed;
}
function enqueue(name: EventName, projectId: string | null, properties: Properties): AnalyticsEvent {
  const e: AnalyticsEvent = { schema_version: 1, event_version: 1, event_id: crypto.randomUUID(), event_name: name, occurred_at: Date.now(), session_id: session!.session_id, page_view_id: pageViewId, sequence: ++session!.sequence, path, project_id: projectId, properties };
  let batch = queue.at(-1);
  if (!batch || batch.session.session_id !== session!.session_id || batch.events.length >= MAX_BATCH) {
    const { session_id, started_at, landing_path, acquisition } = session!;
    batch = { session: { session_id, started_at, landing_path, acquisition }, events: [] };
    queue.push(batch);
  }
  batch.events.push(e);
  // An unavailable collector must never grow memory indefinitely.
  if (queue.length > 8) queue.shift();
  persist();
  return e;
}
export function track(name: EventName, projectId: string | null = null, properties: Properties = {}): AnalyticsEvent | null {
  if (!enabled || !analyticsAllowed()) return null;
  try {
    const current = normalizedPath(location.pathname);
    if (!current) return null;
    const renewed = ensureSession();
    if (renewed || path !== current || !pageViewId) {
      path = current; pageViewId = crypto.randomUUID();
      enqueue("page_view", projectForPath(path), { page_type: path === "/" ? "home" : "case_study" });
    }
    if (name === "page_view") return null;
    if (name === "project_engaged") {
      if (!projectId || engaged.has(projectId)) return null;
      engaged.add(projectId);
    }
    if (name === "panel_view") {
      const key = `${pageViewId}:${properties.panel_id}:${properties.selection_origin}`;
      if (impressions.has(key)) return null;
      impressions.add(key);
    }
    const event = enqueue(name, projectId, properties);
    if (name === "link_click" || name === "demo_request" || queue.length > 1 || queue[0]?.events.length === MAX_BATCH) void flushAnalytics();
    return event;
  } catch { return null; }
}
export function trackPageView() {
  track("page_view");
  const project = typeof location === "undefined" ? null : projectForPath(location.pathname);
  if (project) track("project_engaged", project, { reason: "case_study" });
}
export function demoAnalyticsContext() {
  try {
    const requestId = crypto.randomUUID();
    const attempt = track("demo_request", "sierra-class-helper", { request_id: requestId });
    if (!attempt || !session) return { requestId, header: null };
    const { session_id, started_at, landing_path, acquisition } = session;
    return { requestId, header: JSON.stringify({ session: { session_id, started_at, landing_path, acquisition }, events: [attempt] }) };
  } catch { return { requestId: null, header: null }; }
}

export async function flushAnalytics(unloading = false) {
  if (!queue.length || !analyticsAllowed()) return;
  if (unloading) {
    // sendBeacon's true means queued, not delivered. Keep IDs stable for any retry.
    for (const batch of [...queue]) {
      try {
        if (navigator.sendBeacon("/api/analytics", new Blob([JSON.stringify(batch)], { type: "application/json" }))) queue = queue.filter((b) => b !== batch);
      } catch { /* The next normal flush can retry. */ }
    }
    if (queue.length) void flushAnalytics(); // keepalive fallback if the beacon queue refused a batch
    return;
  }
  if (sending) return;
  sending = true;
  try {
    // Detach snapshots: events added while fetch is pending must not be lost.
    const pending = queue;
    queue = [];
    for (const batch of pending) {
      let delivered = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await fetch("/api/analytics", { method: "POST", credentials: "omit", cache: "no-store", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch), signal: AbortSignal.timeout(5000) });
          if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) { delivered = true; break; }
          if (response.status === 429) break;
        } catch { /* Retry only analytics, never the demo request. */ }
      }
      if (!delivered) queue.unshift(batch);
    }
    queue = queue.slice(-8);
  } finally { sending = false; }
}

export async function startAnalytics(onReady: () => void = () => {}) {
  if (!analyticsAllowed()) return () => {};
  try {
    const response = await fetch("/api/analytics/config", { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) return () => {};
    const config = await response.json() as { enabled?: boolean; web_analytics_token?: string | null };
    if (config.enabled !== true || !analyticsAllowed()) return () => {};
    enabled = true;
    if (/^[a-f0-9]{32}$/.test(config.web_analytics_token ?? "") && !document.querySelector('script[src*="static.cloudflareinsights.com/beacon.min.js"]')) {
      const script = document.createElement("script");
      script.type = "module"; script.src = "https://static.cloudflareinsights.com/beacon.min.js";
      script.dataset.cfBeacon = JSON.stringify({ token: config.web_analytics_token });
      script.dataset.portfolioBeacon = ""; document.head.appendChild(script);
    }
    const onClick = (e: MouseEvent) => {
      if (e.type === "auxclick" && e.button !== 1) return;
      const anchor = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const destination = destinationForHref(anchor.href);
      if (!destination) return;
      const scope = anchor.closest<HTMLElement>("[data-project-id]")?.dataset.projectId;
      const projectId = destination.project_id ?? scope ?? projectForPath(location.pathname);
      const placement = anchor.closest(".profile-links, header") ? "header" : anchor.closest("footer") ? "footer" : anchor.closest(".case-study") ? "case_study" : anchor.closest(".ptabs-panel") ? "project_panel" : "other";
      if (projectId) track("project_engaged", projectId, { reason: "link" });
      track("link_click", projectId, { destination_id: destination.destination_id, placement, interaction: e.detail === 0 ? "keyboard" : "pointer" });
    };
    const onHidden = () => { if (document.hidden) void flushAnalytics(true); };
    const onPageHide = () => { void flushAnalytics(true); };
    document.addEventListener("click", onClick);
    document.addEventListener("auxclick", onClick);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    const interval = setInterval(() => { void flushAnalytics(); }, 10000);
    trackPageView(); onReady();
    return () => {
      document.removeEventListener("click", onClick); document.removeEventListener("auxclick", onClick);
      document.removeEventListener("visibilitychange", onHidden); window.removeEventListener("pagehide", onPageHide);
      clearInterval(interval);
    };
  } catch { return () => {}; }
}
