import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

test("Cloudflare collector validates and deduplicates real D1 writes, and records demo rejection without upstream calls", { skip: process.env.TEST_RUNTIME !== "vinext", timeout: 60000 }, async () => {
  const storage = await mkdtemp(join(tmpdir(), "portfolio-analytics-runtime-"));
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
  const cli = "node_modules/wrangler/bin/wrangler.js";
  const base = "http://127.0.0.1:3112";
  let app; let output = "";
  const execute = (args) => {
    const result = spawnSync(process.execPath, [cli, "d1", "execute", "portfolio-analytics", "--config", "wrangler.jsonc", "--local", "--persist-to", storage, ...args], { env, encoding: "utf8", timeout: 15000 });
    assert.equal(result.status,0,result.stderr || result.stdout);
    return result.stdout;
  };
  const query = sql => JSON.parse(execute(["--command",sql,"--json"]))[0].results;
  try {
    execute(["--file", "analytics/migrations/0001_portfolio.sql"]);
    app = spawn(process.execPath, [cli, "dev", "--config", "dist/server/wrangler.json", "--config", "wrangler.response-store.jsonc", "--local", "--ip", "127.0.0.1", "--port", "3112", "--local-upstream", "benrosar.io", "--upstream-protocol", "https", "--inspector-port", "0", "--persist-to", storage,
      // Even a future test mistake must never reach the paid demo backend.
      "--var", "SIERRA_API_URL:http://127.0.0.1:1"], { env, stdio:["ignore","pipe","pipe"] });
    app.stdout.on("data", c => { output += c; }); app.stderr.on("data", c => { output += c; });
    const deadline=Date.now()+30000;
    while (!output.includes(`Ready on ${base}`)) {
      if (app.exitCode !== null || Date.now()>deadline) throw new Error(output.slice(-10000));
      await delay(100);
    }
    const config=await fetch(`${base}/api/analytics/config`);
    assert.equal((await config.json()).enabled,true);
    const now=Date.now(), sid=crypto.randomUUID(), requestId=crypto.randomUUID();
    const session={session_id:sid,started_at:now-1000,landing_path:"/",acquisition:{referrer_host:"",source:"",medium:"",campaign:"",content:"",channel:"direct_unknown",device:"desktop"}};
    const event={schema_version:1,event_version:1,event_id:crypto.randomUUID(),event_name:"page_view",occurred_at:now,session_id:sid,page_view_id:crypto.randomUUID(),sequence:1,path:"/",project_id:null,properties:{page_type:"home"}};
    const post=(payload,headers={}) => fetch(`${base}/api/analytics`,{method:"POST",headers:{origin:"https://benrosar.io","content-type":"application/json",...headers},body:typeof payload==="string"?payload:JSON.stringify(payload)});
    const batch={session,events:[event]};
    assert.equal((await post(batch)).status,204);
    assert.equal((await post(batch)).status,204);
    assert.equal((await post(batch,{origin:"https://evil.test"})).status,403);
    assert.equal((await post("{bad")).status,400);
    const forged={...event,event_id:crypto.randomUUID(),event_name:"demo_result",project_id:"sierra-class-helper",properties:{request_id:requestId,outcome:"success",duration_ms:1}};
    assert.equal((await post({session,events:[forged]})).status,400);
    assert.equal(query("SELECT COUNT(*) AS n FROM events")[0].n,1);
    const attempt={...event,event_id:crypto.randomUUID(),event_name:"demo_request",project_id:"sierra-class-helper",properties:{request_id:requestId},sequence:2};
    const response=await fetch(`${base}/api/chat`,{method:"POST",headers:{origin:"https://benrosar.io","content-type":"application/json","x-portfolio-analytics":JSON.stringify({session,events:[attempt]})},body:JSON.stringify({message:"private test text"})});
    assert.equal(response.status,401); await response.text();
    let outcomes=[];
    for(let i=0;i<10;i++) {
      outcomes=query("SELECT properties FROM events WHERE event_name='demo_result'");
      if(outcomes.length) break;
      await delay(100);
    }
    assert.equal(outcomes.length,1,output.slice(-3000));
    assert.equal(JSON.parse(outcomes[0].properties).outcome,"auth_rejected");
    assert.ok(!JSON.stringify(query("SELECT * FROM events")).includes("private test text"));
  } finally {
    if(app && app.exitCode===null) {
      const exited=once(app,"exit"); app.kill("SIGTERM");
      const force=setTimeout(()=>app.kill("SIGKILL"),5000);
      try {await exited;} finally {clearTimeout(force);}
    }
    await rm(storage,{recursive:true,force:true});
  }
});
