# Portfolio analytics

The portfolio tracks whether visitors explore Ben's work and take a career-related next step. Practice-tool telemetry stays in its existing Analytics Engine datasets and is not joined to portfolio identities.

## Architecture

- Cloudflare Web Analytics is already enabled through automatic injection for `benrosar.io`. Keep `CF_WEB_ANALYTICS_TOKEN` empty to avoid a second beacon. If switching to manual installation, disable automatic injection first, then set the public token.
- `PortfolioAnalytics` tracks initial and client-side route views, allowlisted links, and deliberate project engagement.
- `POST /api/analytics` validates and writes bounded batches to D1. Only the exact production origin is enabled; development, preview hosts, and the original Next/Node runtime are disabled.
- The chat route schedules server-observed outcomes with `after()`. No analytics data or request IDs are forwarded to the Sierra backend. Google identity and quota storage remain separate.
- `wrangler.analytics.jsonc` defines a private scheduled Worker that recomputes summaries and expires data daily at 03:15 UTC. It has no public route or preview URL.
- The Vite alias replaces only the analytics bindings adapter with native `cloudflare:workers` access. It does not alias the platform module or change other Workers.

## Events and schema

See `lib/analytics-schema.ts` for the versioned, validated contract. Event names are `page_view`, `panel_view`, `panel_select`, `project_engaged`, `link_click`, `demo_open`, `demo_auth_result`, `demo_request`, `demo_result`, and `demo_answer_rendered`.

`sessions` holds short-lived session context and first-entry attribution. `events` holds event IDs, envelope/event versions, client occurrence and server receipt times, sequence, page-view ID, trusted production/site/release fields, path, optional project ID, and allowlisted properties JSON. `daily_metrics` holds UTC session-start cohorts and metric-definition versions, with overall, channel, and project dimensions. Counts and denominators are retained rather than averaged percentages.

Sessions use a random tab-scoped ID in sessionStorage, expire after 30 minutes of inactivity, and renew after 23 hours at most. Storage failure falls back to memory. Sessions do not represent unique people and do not connect tabs, devices, Google accounts, or practice-site identities.

The automatic project tour emits impressions with `selection_origin=automatic`. It never emits deliberate selections or engagement. A panel impression requires an active panel with at least 50% visibility for one continuous second while the document is visible. Engagement means explicit tab selection, a case-study visit, a known project link, or opening the live demo; it is not a time-on-page claim. Counts deduplicate by session in reports.

Demo credential receipt is a client observation, not verified authentication. Server results distinguish success, quota block, authentication rejection, rate limit, timeout, invalid request, unavailable configuration, and upstream failure. A separate rendered-answer event records browser display, correlated by opaque request ID. Server results cannot be submitted through the public collector. Client/server clock skew does not invalidate a request-ID match.

## Attribution and privacy

Entry attribution retains only a referrer hostname and `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`. Campaign labels accept lowercase letters, numbers, `_` and `-`, at most 64 characters. Use generic labels such as `linkedin`, `social`, `portfolio`, and `profile`; never encode people, specific applications, or contact information in them. Invalid labels are discarded. Device categories are approximated from viewport width.

There is no permanent visitor ID, fingerprint, raw IP, full referrer/URL, chat text, Google token/account ID, email, or arbitrary error message in D1. The platform rate limiter uses the connecting IP transiently; it is not written to analytics.

Custom tracking honors browser Do Not Track and Global Privacy Control. To exclude this browser from custom tracking (for example, Ben's own testing), set `localStorage.setItem("portfolio-analytics-disabled", "1")` on the portfolio and reload. Remove that item to re-enable it. These controls affect custom tracking; the existing Cloudflare-injected Web Analytics beacon has its own behavior.

Delivery uses small batches, a 10-second flush, immediate action flushes, and best-effort page-hide beacons. Failed normal requests retry with identical IDs; D1 deduplicates them. Buffers and bodies are bounded. Blockers, browser termination, failed beacons, bot traffic, and spoofed events can affect coverage. Reports describe observed activity, not a precise census or proof of recruiter identity.

## Local validation and reports

```sh
npm run analytics:types
npm run analytics:migrate:local
npm test
npm run build
npm run test:integration
npm run build:vinext
npm run test:integration:vinext
npm run analytics:report -- overview --local
```

The real collector is disabled on localhost. Its request validation/storage is tested with SQL fixtures and in an isolated Cloudflare runtime with a production-origin request URL; tests never write to production analytics or call paid AI services.

Private reports are CLI/D1 queries; there is no public analytics API or dashboard:

```sh
npm run analytics:report -- overview --remote
npm run analytics:report -- projects --remote
npm run analytics:report -- demo --remote
npm run analytics:report -- placements --remote
npm run analytics:report -- history --remote
```

Review counts and rates over 28 days, expanding the window for sparse traffic. The primary metric is sessions with résumé, email, or LinkedIn clicks divided by observed sessions; each destination is also reported separately. Project associations require a subsequent action within the same session and do not establish causation. Project rows are not additive. The demo report uses ordered client steps and exact request-ID joins to server outcomes. Do not divide these counts by Cloudflare Web Analytics visitors. Neither email clicks nor résumé clicks prove a completed contact or document read.

## Provisioning and deployment

The Cloudflare D1 database `portfolio-analytics` is bound in both Wrangler configurations. Apply its migration before deploying the portfolio, then publish the scheduled Worker:

```sh
npm run analytics:migrate:remote
npm run deploy:analytics-maintenance
npm run deploy:vinext
```

Keep both configs' database IDs aligned. Regenerate binding types after configuration changes. Verify `https://benrosar.io/api/analytics/config` returns `enabled: true`; preview hosts must return false. Verify a real session's allowed events in D1, and confirm the scheduled Worker reports successful runs. Monitor D1 usage and `analytics_write_failed`, `analytics_demo_write_failed`, and `analytics_maintenance_failed` logs. `ANALYTICS_ENABLED=false` stops custom ingestion without affecting the portfolio or demo.

Raw events/session records expire after 90 days of inactivity. Overall/channel/project daily summaries last 24 months. Recent cohorts are recomputed for late deliveries; missing cohorts are backfilled after scheduler downtime. Detailed campaign, placement, and demo breakdowns are available within the raw retention window. Historical daily session counts are additive as session cohorts, not unique people.

## Adding a project or tab

1. Add its content to `lib/content.ts`; project slugs automatically become allowed project IDs and case-study paths.
2. Set its `ProjectTab.projectId` to that stable ID. The tab ID can differ and its display label can change.
3. Repository/evidence links in the content registry are recognized automatically. Add any new deployed destination to `destinationForHref`; do not collect arbitrary hrefs.
4. Reuse the existing events and reports. Extend validated properties or introduce an event version only when the interaction semantics change. No database migration is required for a new project.

References: [D1 bindings](https://developers.cloudflare.com/d1/worker-api/), [rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), [Web Analytics SPA measurement](https://developers.cloudflare.com/web-analytics/get-started/web-analytics-spa/).
