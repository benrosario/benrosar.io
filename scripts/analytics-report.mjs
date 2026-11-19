import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
const [report = "overview", ...options] = process.argv.slice(2);
const allowed = ["overview", "projects", "demo", "placements", "history"];
if (!allowed.includes(report) || options.some((v) => !["--local", "--remote"].includes(v)) || options.length > 1) {
  console.error("Usage: npm run analytics:report -- [overview|projects|demo|placements|history] [--local|--remote]");
  process.exit(1);
}
const file = `analytics/reports/${report}.sql`;
if (!existsSync(file)) throw new Error("Missing report");
// Remote --file uses D1's import API, which discards SELECT result rows.
const result = spawnSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "portfolio-analytics", "--config", "wrangler.jsonc", options[0] ?? "--local", `--command=${readFileSync(file, "utf8")}`], { stdio: "inherit" });
process.exit(result.status ?? 1);
