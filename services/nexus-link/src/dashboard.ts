export function renderNexusLinkDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nexus Link — Headless Browser Engine for AI Agents</title>
  <style>
    :root {
      --bg: #070b14;
      --panel: #0f172a;
      --panel-2: #111c33;
      --border: #1e293b;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #10b981;
      --amber: #f59e0b;
      --red: #ef4444;
      --purple: #a78bfa;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: radial-gradient(circle at top right, #0f1d38 0%, var(--bg) 55%);
      color: var(--text);
      min-height: 100vh;
      padding: 24px;
    }
    .container { max-width: 1360px; margin: 0 auto; }
    header {
      display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px;
      border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 24px;
    }
    .brand h1 { font-size: 1.55rem; letter-spacing: -0.02em; display: flex; align-items: center; gap: 10px; }
    .badge {
      font-size: 0.72rem; padding: 3px 9px; border-radius: 999px; font-weight: 600;
      background: rgba(56, 189, 248, 0.14); color: var(--accent); border: 1px solid rgba(56, 189, 248, 0.35);
    }
    .badge-ok { background: rgba(16, 185, 129, 0.14); color: var(--green); border-color: rgba(16, 185, 129, 0.35); }
    .badge-danger { background: rgba(239, 68, 68, 0.14); color: var(--red); border-color: rgba(239, 68, 68, 0.35); }
    .subtitle { color: var(--muted); font-size: 0.9rem; margin-top: 4px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 24px; }
    .kpi {
      background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px;
    }
    .kpi-label { font-size: 0.78rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
    .kpi-value { font-size: 1.7rem; font-weight: 700; margin-top: 6px; color: #f8fafc; }
    .grid-2 { display: grid; grid-template-columns: 1.25fr 1fr; gap: 18px; margin-bottom: 18px; }
    @media (max-width: 980px) { .grid-2 { grid-template-columns: 1fr; } }
    .card {
      background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 18px;
    }
    .card h2 { font-size: 1rem; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; }
    .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; }
    input, select, button {
      background: var(--panel-2); color: var(--text); border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 11px; font-size: 0.86rem; width: 100%;
    }
    button {
      background: linear-gradient(135deg, #0284c7, #2563eb); border: none; font-weight: 600; cursor: pointer;
    }
    button:hover { filter: brightness(1.1); }
    button.secondary { background: var(--panel-2); border: 1px solid var(--border); }
    table { width: 100%; border-collapse: collapse; font-size: 0.83rem; }
    th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; font-size: 0.74rem; text-transform: uppercase; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.78rem; }
    .a11y-tree {
      background: #050911; border: 1px solid var(--border); border-radius: 8px; padding: 12px;
      max-height: 290px; overflow: auto; font-family: ui-monospace, monospace; font-size: 0.78rem; line-height: 1.5;
    }
    .node-ref { color: var(--accent); font-weight: 700; }
    .node-role { color: var(--purple); }
    .status-msg { margin-top: 10px; font-size: 0.82rem; color: var(--accent); min-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <h1>Nexus Link <span class="badge">Platform #5 · Chrome for AI</span></h1>
        <div class="subtitle">Deterministic Headless Browser Engine · Semantic Accessibility Trees · SSRF Firewall · Ed25519 Execution Receipts</div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <span id="audit-badge" class="badge badge-ok">Audit Chain: Checking...</span>
        <button class="secondary" style="width:auto;padding:8px 14px;" onclick="refreshOverview()">Refresh Fleet</button>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Active Sessions</div><div class="kpi-value" id="kpi-active">-</div></div>
      <div class="kpi"><div class="kpi-label">Browser Actions</div><div class="kpi-value" id="kpi-actions">-</div></div>
      <div class="kpi"><div class="kpi-label">Signed Receipts</div><div class="kpi-value" id="kpi-receipts">-</div></div>
      <div class="kpi"><div class="kpi-label">SSRF / Policy Blocks</div><div class="kpi-value" id="kpi-blocks" style="color:var(--amber)">-</div></div>
      <div class="kpi"><div class="kpi-label">Signer Key ID</div><div class="kpi-value mono" id="kpi-signer" style="font-size:1.05rem;padding-top:6px;">-</div></div>
    </section>

    <div class="grid-2">
      <div class="card">
        <h2>Spawn Headless Browser Session &amp; Navigate</h2>
        <div class="form-row">
          <input id="agentDid" placeholder="Agent DID (did:trustchain:...)" value="did:trustchain:mainnet:AlphaQuantHedgeAgent01" />
          <input id="taskLabel" placeholder="Task Label" value="Verify Live Pricing & Tables" />
        </div>
        <div class="form-row">
          <input id="allowedDomains" placeholder="Allowed Domains (comma-separated, optional)" />
          <input id="targetUrl" placeholder="Target URL (https://... or test SSRF http://169.254.169.254/...)" value="https://example.com" />
        </div>
        <div class="form-row">
          <button onclick="spawnAndNavigate()">Create Session &amp; Navigate</button>
          <button class="secondary" onclick="testSsrfBlock()">Test SSRF Cloud-Metadata Firewall</button>
        </div>
        <div id="statusMsg" class="status-msg"></div>

        <h2 style="margin-top:16px;">Active Headless Fleet</h2>
        <table>
          <thead><tr><th>Session</th><th>Agent</th><th>Current Page</th><th>Actions</th><th>Status</th></tr></thead>
          <tbody id="sessionsBody"></tbody>
        </table>
      </div>

      <div class="card">
        <h2>Live DOM Accessibility Tree Inspector <span id="inspector-title" class="badge">Select Session</span></h2>
        <div id="a11yTree" class="a11y-tree">Loading accessibility tree...</div>
        <h2 style="margin-top:16px;">SSRF &amp; Egress Policy Blocks</h2>
        <table>
          <thead><tr><th>Rule</th><th>Attempted URL</th><th>Time</th></tr></thead>
          <tbody id="blocksBody"></tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Ed25519 Signed Page Execution Receipts (Ready for A2A Clear / SkillSwap / Synapse Net)</h2>
      <table>
        <thead><tr><th>Receipt ID</th><th>Action</th><th>Final URL</th><th>DOM SHA-256</th><th>A11y Nodes</th><th>Verify</th></tr></thead>
        <tbody id="receiptsBody"></tbody>
      </table>
    </div>
  </div>

  <script>
    let latestOverview = null;
    function esc(s) {
      return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    }
    async function refreshOverview() {
      const res = await fetch("/api/v1/overview");
      const data = await res.json();
      latestOverview = data;
      document.getElementById("kpi-active").textContent = data.activeSessions + " / " + data.totalSessions;
      document.getElementById("kpi-actions").textContent = data.totalActions;
      document.getElementById("kpi-receipts").textContent = data.totalReceipts;
      document.getElementById("kpi-blocks").textContent = data.totalSecurityBlocks;
      document.getElementById("kpi-signer").textContent = data.signerKeyId;
      const badge = document.getElementById("audit-badge");
      badge.textContent = data.auditChainValid ? "Audit Chain: VALID (" + data.auditEntries + ")" : "Audit Chain: TAMPERED";
      badge.className = "badge " + (data.auditChainValid ? "badge-ok" : "badge-danger");

      const sBody = document.getElementById("sessionsBody");
      sBody.innerHTML = data.recentSessions.map((s) =>
        '<tr style="cursor:pointer" onclick="inspectSession(\\'' + esc(s.sessionId) + '\\')">' +
        '<td class="mono">' + esc(s.sessionId.slice(0, 18)) + '</td>' +
        '<td>' + esc(s.agentName) + '</td>' +
        '<td class="mono">' + esc((s.currentUrl || "idle").slice(0, 34)) + '</td>' +
        '<td>' + s.actionCount + ' (' + s.blockedCount + ' blk)</td>' +
        '<td><span class="badge ' + (s.status === "ACTIVE" ? "badge-ok" : "") + '">' + esc(s.status) + '</span></td>' +
        '</tr>'
      ).join("") || '<tr><td colspan="5" style="color:var(--muted)">No sessions yet.</td></tr>';

      const bBody = document.getElementById("blocksBody");
      bBody.innerHTML = data.recentBlocks.map((b) =>
        '<tr><td><span class="badge badge-danger">' + esc(b.rule) + '</span></td>' +
        '<td class="mono">' + esc(b.attemptedUrl.slice(0, 38)) + '</td>' +
        '<td class="mono">' + esc(b.blockedAt.slice(11, 19)) + 'Z</td></tr>'
      ).join("") || '<tr><td colspan="3" style="color:var(--muted)">No security blocks recorded.</td></tr>';

      const rBody = document.getElementById("receiptsBody");
      rBody.innerHTML = data.recentReceipts.map((r, idx) =>
        '<tr><td class="mono">' + esc(r.receiptId) + '</td>' +
        '<td><span class="badge">' + esc(r.actionType) + '</span></td>' +
        '<td class="mono">' + esc(r.finalUrl.slice(0, 42)) + '</td>' +
        '<td class="mono">' + esc(r.domSha256.slice(0, 16)) + '...</td>' +
        '<td>' + r.accessibilityNodeCount + '</td>' +
        '<td><button class="secondary" style="width:auto;padding:4px 10px;font-size:0.74rem;" onclick="verifyReceipt(' + idx + ')">Verify Ed25519</button></td></tr>'
      ).join("") || '<tr><td colspan="6" style="color:var(--muted)">No receipts issued yet.</td></tr>';

      if (data.recentSessions.length > 0) {
        renderInspector(data.recentSessions[0]);
      }
    }

    function inspectSession(id) {
      if (!latestOverview) return;
      const found = latestOverview.recentSessions.find((s) => s.sessionId === id);
      if (found) renderInspector(found);
    }

    function renderInspector(session) {
      document.getElementById("inspector-title").textContent = session.currentTitle || session.sessionId;
      const treeEl = document.getElementById("a11yTree");
      if (!session.lastSnapshot) {
        treeEl.textContent = "Session idle — navigate to a URL to inspect its Accessibility Tree.";
        return;
      }
      const snap = session.lastSnapshot;
      const lines = [
        '<div><strong>URL:</strong> ' + esc(snap.finalUrl) + ' (HTTP ' + snap.httpStatus + ', ' + snap.latencyMs + 'ms)</div>',
        '<div><strong>DOM SHA-256:</strong> ' + esc(snap.domSha256) + '</div><hr style="border-color:#1e293b;margin:8px 0;">',
        ...snap.accessibilityTree.map((n) =>
          '<div><span class="node-ref">' + esc(n.ref) + '</span> <span class="node-role">[' + esc(n.role) + ']</span> ' +
          esc(n.name) + (n.href ? ' &rarr; ' + esc(n.href) : '') + (n.value ? ' (value="' + esc(n.value) + '")' : '') + '</div>'
        ),
      ];
      treeEl.innerHTML = lines.join("");
    }

    async function spawnAndNavigate() {
      const msg = document.getElementById("statusMsg");
      msg.textContent = "Creating headless session...";
      const allowed = document.getElementById("allowedDomains").value.split(",").map((s) => s.trim()).filter(Boolean);
      const sRes = await fetch("/api/v1/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentDid: document.getElementById("agentDid").value.trim(),
          taskLabel: document.getElementById("taskLabel").value.trim(),
          allowedDomains: allowed,
        }),
      });
      const sData = await sRes.json();
      if (!sRes.ok) { msg.textContent = "Session error: " + (sData.error || sRes.status); return; }
      msg.textContent = "Navigating " + document.getElementById("targetUrl").value.trim() + "...";
      const nRes = await fetch("/api/v1/sessions/" + encodeURIComponent(sData.sessionId) + "/navigate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: document.getElementById("targetUrl").value.trim() }),
      });
      const nData = await nRes.json();
      msg.textContent = nRes.ok
        ? "Issued Ed25519 Receipt " + nData.receipt.receiptId + " (" + nData.snapshot.accessibilityTree.length + " a11y nodes)"
        : "Blocked/Failed (" + nRes.status + "): " + (nData.error || "Unknown");
      await refreshOverview();
    }

    async function testSsrfBlock() {
      document.getElementById("targetUrl").value = "http://169.254.169.254/latest/meta-data/";
      await spawnAndNavigate();
    }

    async function verifyReceipt(idx) {
      const receipt = latestOverview?.recentReceipts?.[idx];
      if (!receipt) return;
      const res = await fetch("/api/v1/receipts/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receipt }),
      });
      const out = await res.json();
      document.getElementById("statusMsg").textContent =
        "Receipt " + receipt.receiptId + " Ed25519 signature: " + (out.valid ? "VERIFIED VALID" : "INVALID (" + out.reason + ")");
    }

    refreshOverview();
  </script>
</body>
</html>`;
}
