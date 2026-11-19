import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBatch } from "../lib/analytics-schema.ts";

function browser(fetcher) {
  const events = new Map();
  const storage = () => { const values = new Map(); return { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) }; };
  globalThis.location = new URL("https://benrosar.io/?utm_source=linkedin&utm_medium=social&utm_campaign=portfolio");
  globalThis.innerWidth = 1280;
  globalThis.localStorage = storage(); globalThis.sessionStorage = storage();
  globalThis.document = { referrer: "https://www.linkedin.com/feed/?private=secret", hidden: false,
    querySelector: () => null,
    addEventListener: (n,f) => events.set(n,f), removeEventListener: n => events.delete(n),
  };
  globalThis.window = { addEventListener: (n,f) => events.set(n,f), removeEventListener: n => events.delete(n) };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { doNotTrack: "0", sendBeacon: () => false } });
  globalThis.fetch = async (url, options) => url === "/api/analytics/config" ? Response.json({enabled:true}) : fetcher(url, options);
  return events;
}
let version = 0;
const load = () => import(`../lib/analytics-client.ts?test=${++version}`);

test("client handles route changes, session renewal, and deliberate engagement without private URLs", async () => {
  const sent = [];
  browser(async (_url, options) => { sent.push(JSON.parse(options.body)); return new Response(null,{status:204}); });
  const client = await load(); const stop = await client.startAnalytics();
  try {
    client.track("project_engaged", "sierra-class-helper", { reason: "panel_select" });
    client.track("project_engaged", "sierra-class-helper", { reason: "panel_select" });
    client.track("panel_view", "practice-61a", { panel_id: "practice", selection_origin: "automatic" });
    client.track("panel_view", "practice-61a", { panel_id: "practice", selection_origin: "automatic" });
    await client.flushAnalytics();
    assert.ok(sent.every(b => parseBatch(b)));
    const first = sent.flatMap(b => b.events);
    assert.equal(first.filter(e => e.event_name === "project_engaged").length,1);
    assert.equal(first.filter(e => e.event_name === "panel_view").length,1);
    assert.ok(!JSON.stringify(sent).includes("private"));
    assert.ok(!JSON.stringify(sent).includes("?"));
    const oldSession = sent[0].session.session_id;
    location.pathname = "/projects/sierra-class-helper";
    client.trackPageView(); await client.flushAnalytics();
    assert.equal(sent.at(-1).events[0].event_name,"page_view");
    assert.equal(sent.at(-1).session.session_id, oldSession);
    const oldNow = Date.now;
    Date.now = () => oldNow() + 31 * 60 * 1000;
    try { client.track("demo_open", "sierra-class-helper"); await client.flushAnalytics(); }
    finally { Date.now = oldNow; }
    assert.notEqual(sent.at(-1).session.session_id,oldSession);
    assert.equal(sent.at(-1).events[0].event_name,"page_view");
  } finally { stop(); }
});

test("delivery retries keep IDs stable and events added during an in-flight batch survive", async () => {
  const sent = []; let resolve;
  browser(async (_url, options) => {
    sent.push(JSON.parse(options.body));
    if (sent.length === 1) return new Promise(r => { resolve=r; });
    if (sent.length === 2) return new Response(null,{status:503});
    return new Response(null,{status:204});
  });
  const client = await load(); const stop = await client.startAnalytics();
  try {
    const flushing = client.flushAnalytics();
    client.track("demo_open","sierra-class-helper");
    resolve(new Response(null,{status:204})); await flushing;
    await client.flushAnalytics();
    assert.equal(sent[0].events.length,1);
    assert.equal(sent[1].events[0].event_name,"demo_open");
    assert.deepEqual(sent[1],sent[2]);
  } finally { stop(); }
});

test("privacy preferences and previews disable collection; blocked storage has a memory fallback", async () => {
  let calls=0;
  browser(async () => { calls++; return new Response(null,{status:204}); });
  const client = await load();
  location = new URL("https://preview.workers.dev/"); assert.equal(client.analyticsAllowed(), false);
  location = new URL("https://benrosar.io/"); navigator.globalPrivacyControl=true; assert.equal(client.analyticsAllowed(),false);
  navigator.globalPrivacyControl=false; navigator.doNotTrack="1"; assert.equal(client.analyticsAllowed(),false);
  navigator.doNotTrack="0"; localStorage.setItem("portfolio-analytics-disabled","1"); assert.equal(client.analyticsAllowed(),false);
  localStorage.removeItem("portfolio-analytics-disabled");
  sessionStorage.getItem = () => { throw new Error("blocked"); }; sessionStorage.setItem = () => { throw new Error("blocked"); };
  const stop=await client.startAnalytics();
  try { await client.flushAnalytics(); assert.equal(calls,1); } finally { stop(); }
});

test("analytics context failure cannot interrupt a demo request", async () => {
  browser(async () => new Response(null,{status:204}));
  const client=await load(); const stop=await client.startAnalytics();
  const original=crypto.randomUUID;
  try {
    crypto.randomUUID=()=>{throw new Error("unavailable")};
    assert.deepEqual(client.demoAnalyticsContext(),{requestId:null,header:null});
  } finally {crypto.randomUUID=original;stop();}
});
