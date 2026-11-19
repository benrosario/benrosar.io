import { publicAnalyticsConfig } from "@/lib/analytics-server";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return Response.json(publicAnalyticsConfig(request), { headers: { "Cache-Control": "no-store" } });
}
