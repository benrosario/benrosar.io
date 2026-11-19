"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { startAnalytics, trackPageView } from "@/lib/analytics-client";

export function PortfolioAnalytics() {
  const pathname = usePathname();
  useEffect(() => {
    let stopped = false;
    let cleanup = () => {};
    void startAnalytics().then((stop) => { if (stopped) stop(); else cleanup = stop; });
    return () => { stopped = true; cleanup(); };
  }, []);
  useEffect(() => { trackPageView(); }, [pathname]);
  return null;
}
