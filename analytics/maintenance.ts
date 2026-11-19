import { maintainAnalytics } from "../lib/analytics-store";

export default {
  async scheduled(_controller, env) {
    try { await maintainAnalytics(env.PORTFOLIO_ANALYTICS); }
    catch { console.error(JSON.stringify({ event: "analytics_maintenance_failed" })); throw new Error("Analytics maintenance failed"); }
  },
  fetch() { return new Response(null, { status: 404 }); },
} satisfies ExportedHandler<Env>;
