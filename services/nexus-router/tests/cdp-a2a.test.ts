import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { NexusCdpAiBrowserManager, NexusDepinRouter } from "../src/index";

describe("GitHub Top-Repo Architecture Integration: Real Headless Chrome CDP AI Browser + Google A2A + LangGraph HITL", () => {
  let router: NexusDepinRouter;
  let routerUrl = "";
  let fixtureServer: http.Server;
  let fixtureUrl = "";
  let cdpManager: NexusCdpAiBrowserManager;

  before(async () => {
    // Local HTML fixture server so CDP Chrome test is 100% deterministic & offline-safe
    fixtureServer = http.createServer((req, res) => {
      if (req.url === "/details") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><head><title>Verified Details Page</title></head><body><h1>Details Unlocked</h1><p>CDP Click Navigation Succeeded!</p></body></html>");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(
        `<html><head><title>Nexus CDP Fixture</title><meta name="description" content="AI Browser Test Page"/></head>
         <body>
           <h1>Autonomous Browser Arena</h1>
           <p>Testing browser-use Set-of-Mark indexing, Stagehand act/observe/extract, and Playwright AXTree.</p>
           <input id="q" type="text" placeholder="Search protocol" />
           <a href="/details" style="display:inline-block;padding:8px 14px;background:#1a73e8;color:white;">Open Details</a>
         </body></html>`
      );
    });
    await new Promise<void>((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
    const addr = fixtureServer.address() as { port: number };
    fixtureUrl = `http://127.0.0.1:${addr.port}`;

    router = new NexusDepinRouter();
    routerUrl = await router.listen(0, "127.0.0.1");
    cdpManager = new NexusCdpAiBrowserManager({ allowLocalhost: true });
  });

  after(async () => {
    await cdpManager.closeAll();
    await router.close();
    await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
  });

  test("1. Real Headless Chrome CDP renders live JPEG screenshot, [1..N] bounding boxes, AXTree, Stagehand act/observe/extract & deterministic replay", async () => {
    const info = cdpManager.getEngineInfo();
    assert.equal(info.available, true, "Local Chrome/Edge must be detected on this machine");

    const snap = await cdpManager.navigate({ url: fixtureUrl });
    assert.equal(snap.engine, "chrome-cdp-live");
    assert.equal(snap.title, "Nexus CDP Fixture");
    assert.ok(snap.screenshotDataUrl?.startsWith("data:image/jpeg;base64,"), "Expected real rendered JPEG screenshot");
    assert.ok(snap.interactiveElements.length >= 2, `Expected indexed interactive elements, got ${snap.interactiveElements.length}`);
    assert.ok(snap.axTreeText.includes("[1]"), "Expected Playwright-MCP style AXTree index");
    assert.ok(snap.markdown.includes("Autonomous Browser Arena"), "Expected Firecrawl style Markdown");

    // Stagehand observe() + extract()
    const obs = cdpManager.observeSession(snap.sessionId, "details");
    assert.ok(obs.matches.length >= 1, "Stagehand observe() should find 'Open Details' link");
    const ext = cdpManager.extractStructured(snap.sessionId, ["title", "links", "inputs"]);
    assert.equal(ext.title, "Nexus CDP Fixture");

    // Stagehand act() clicks "Open Details" -> real Chrome navigation!
    const afterClick = await cdpManager.executeAction({
      sessionId: snap.sessionId,
      action: "act",
      instruction: "click Open Details",
    });
    assert.equal(afterClick.title, "Verified Details Page");
    assert.ok(afterClick.recordedSteps.length >= 2);

    // browser-use / Lightpanda deterministic replay
    const replayed = await cdpManager.replaySession(snap.sessionId);
    assert.ok(replayed.replayedSteps >= 2);
    assert.equal(replayed.finalSnapshot.title, "Verified Details Page");
  });

  test("2. Official Google A2A Agent Card, LangGraph HITL Interrupt Gate, Time-Travel Rewind, Shared Agent Memory & x402 Header", async () => {
    // Google A2A /.well-known/agent-card.json
    const cardRes = await fetch(`${routerUrl}/.well-known/agent-card.json`);
    assert.equal(cardRes.status, 200);
    const card = (await cardRes.json()) as { name: string; skills: unknown[]; protocolVersion: string };
    assert.ok(card.skills.length >= 4);
    assert.equal(card.protocolVersion, "0.2.5");

    // Coinbase x402 header compatibility on HTTP 402
    const c402 = await fetch(`${routerUrl}/api/clearing/402/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resource: "/api/a2a/task", amountMicroUsdc: 500_000 }),
    });
    assert.equal(c402.status, 402);
    assert.ok(c402.headers.get("x-payment-required"), "Expected Coinbase x402 X-PAYMENT-REQUIRED header");

    // LangGraph HITL pause -> rewind -> approve -> artifact + auto-memory write
    const taskRes = await fetch(`${routerUrl}/api/a2a/tasks/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        objective: "Audit multi-node settlement escrow and verify invariants",
        requiresHumanApproval: true,
        x402RequiredMicroUsdc: 5_000_000,
      }),
    });
    assert.equal(taskRes.status, 201);
    const task = (await taskRes.json()) as {
      taskId: string;
      state: string;
      checkpoints: Array<{ checkpointId: string; state: string }>;
    };
    assert.equal(task.state, "input-required", "HITL task must pause at A2A input-required state");
    assert.equal(task.checkpoints.length, 3);

    // Approve & resume
    const appRes = await fetch(`${routerUrl}/api/a2a/tasks/${task.taskId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Approved by founder" }),
    });
    assert.equal(appRes.status, 200);
    const approved = (await appRes.json()) as { state: string; artifacts: unknown[] };
    assert.equal(approved.state, "completed");
    assert.equal(approved.artifacts.length, 1);

    // Time-travel rewind back to checkpoint 2 (working)
    const rewRes = await fetch(`${routerUrl}/api/a2a/tasks/${task.taskId}/rewind`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkpointId: task.checkpoints[1]!.checkpointId }),
    });
    assert.equal(rewRes.status, 200);
    const rewound = (await rewRes.json()) as { state: string; checkpoints: unknown[] };
    assert.equal(rewound.state, "working");
    assert.equal(rewound.checkpoints.length, 2);

    // Shared Agent Memory Store recall
    const memRes = await fetch(`${routerUrl}/api/a2a/memory?q=settlement`);
    assert.equal(memRes.status, 200);
    const memBody = (await memRes.json()) as { records: Array<{ key: string }> };
    assert.ok(memBody.records.some((r) => r.key === task.taskId), "Completed task should auto-persist into Shared Agent Memory");
  });
});
