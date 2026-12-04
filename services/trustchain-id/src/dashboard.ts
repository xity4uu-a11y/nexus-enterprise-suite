/**
 * Self-contained enterprise Machine KYC & Reputation Control Plane Dashboard HTML.
 * Zero external CDN dependencies so it works smoothly inside private / air-gapped VPCs.
 */
export function renderTrustChainDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>TrustChain ID — Machine KYC &amp; Agent Reputation Oracle</title>
  <style>
    :root {
      --bg: #070b14;
      --panel: #0d1424;
      --panel-2: #121c30;
      --border: #1e2d4a;
      --text: #e2e8f0;
      --muted: #8b9bb8;
      --cyan: #22d3ee;
      --emerald: #10b981;
      --amber: #f59e0b;
      --rose: #f43f5e;
      --violet: #a78bfa;
      --blue: #3b82f6;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: radial-gradient(circle at 12% 0%, #10203e 0%, var(--bg) 52%);
      color: var(--text);
      font-family: var(--sans);
      min-height: 100vh;
      line-height: 1.45;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(7, 11, 20, 0.88);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      padding: 14px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 38px; height: 38px; border-radius: 10px;
      background: linear-gradient(135deg, var(--cyan), var(--blue));
      display: grid; place-items: center;
      font-weight: 800; color: #04101e; font-size: 16px;
      box-shadow: 0 0 24px rgba(34, 211, 238, 0.35);
    }
    .brand h1 { margin: 0; font-size: 17px; letter-spacing: -0.01em; }
    .brand small { color: var(--muted); font-size: 12px; display: block; }
    .header-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12px; font-weight: 600; padding: 5px 10px; border-radius: 999px;
      border: 1px solid var(--border); background: var(--panel);
    }
    .pill.ok { border-color: rgba(16,185,129,0.45); color: #6ee7b7; background: rgba(16,185,129,0.12); }
    .pill.bad { border-color: rgba(244,63,94,0.45); color: #fda4af; background: rgba(244,63,94,0.12); }
    .pill.info { border-color: rgba(34,211,238,0.4); color: #67e8f9; background: rgba(34,211,238,0.1); }
    button {
      cursor: pointer; border: 1px solid var(--border); border-radius: 8px;
      padding: 8px 13px; font-size: 12px; font-weight: 600;
      background: var(--panel-2); color: var(--text);
      transition: all 0.14s ease;
    }
    button:hover { border-color: var(--cyan); transform: translateY(-1px); }
    button.primary {
      background: linear-gradient(135deg, #06b6d4, #2563eb);
      border-color: transparent; color: #fff;
    }
    button.danger {
      background: rgba(244, 63, 94, 0.14); border-color: rgba(244, 63, 94, 0.45); color: #fda4af;
    }
    button.danger:hover { background: rgba(244, 63, 94, 0.28); border-color: var(--rose); }
    button.success {
      background: rgba(16, 185, 129, 0.14); border-color: rgba(16, 185, 129, 0.45); color: #6ee7b7;
    }
    button.warn {
      background: rgba(245, 158, 11, 0.14); border-color: rgba(245, 158, 11, 0.45); color: #fcd34d;
    }
    main { max-width: 1440px; margin: 0 auto; padding: 20px 24px 48px; }
    .kpis {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 14px; margin-bottom: 20px;
    }
    .kpi {
      background: var(--panel); border: 1px solid var(--border);
      border-radius: 12px; padding: 16px;
    }
    .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .kpi-val { font-size: 28px; font-weight: 800; margin-top: 6px; font-family: var(--mono); }
    .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .layout {
      display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      gap: 18px; align-items: start;
    }
    @media (max-width: 1020px) { .layout { grid-template-columns: 1fr; } }
    .card {
      background: var(--panel); border: 1px solid var(--border);
      border-radius: 14px; overflow: hidden;
    }
    .card-head {
      padding: 14px 18px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      background: rgba(18, 28, 48, 0.65);
    }
    .card-head h2 { margin: 0; font-size: 14px; font-weight: 700; }
    .card-body { padding: 16px 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th {
      text-align: left; font-size: 11px; text-transform: uppercase;
      letter-spacing: 0.05em; color: var(--muted); padding: 10px 12px;
      border-bottom: 1px solid var(--border);
    }
    td { padding: 12px; border-bottom: 1px solid rgba(30,45,74,0.6); vertical-align: middle; }
    tr.agent-row { cursor: pointer; transition: background 0.12s; }
    tr.agent-row:hover { background: rgba(34, 211, 238, 0.06); }
    tr.agent-row.selected { background: rgba(34, 211, 238, 0.12); }
    .mono { font-family: var(--mono); font-size: 12px; }
    .badge {
      display: inline-block; padding: 3px 8px; border-radius: 6px;
      font-size: 11px; font-weight: 700; letter-spacing: 0.03em;
    }
    .tier-INSTITUTIONAL { background: rgba(16,185,129,0.18); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.4); }
    .tier-VERIFIED { background: rgba(34,211,238,0.16); color: #67e8f9; border: 1px solid rgba(34,211,238,0.4); }
    .tier-PROVISIONAL { background: rgba(59,130,246,0.16); color: #93c5fd; border: 1px solid rgba(59,130,246,0.4); }
    .tier-WATCHLIST { background: rgba(245,158,11,0.16); color: #fcd34d; border: 1px solid rgba(245,158,11,0.4); }
    .tier-RESTRICTED { background: rgba(244,63,94,0.18); color: #fda4af; border: 1px solid rgba(244,63,94,0.45); }
    .status-ACTIVE { color: #6ee7b7; }
    .status-KILLED, .status-REVOKED { color: #fda4af; }
    .status-SUSPENDED { color: #fcd34d; }
    .score-bar-wrap { width: 110px; height: 7px; background: #18233a; border-radius: 99px; overflow: hidden; margin-top: 4px; }
    .score-bar { height: 100%; border-radius: 99px; transition: width 0.25s ease; }
    .waterfall {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 12px 0;
    }
    .wf-box {
      background: var(--panel-2); border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 10px;
    }
    .wf-box span { display: block; font-size: 10px; color: var(--muted); text-transform: uppercase; }
    .wf-box strong { font-family: var(--mono); font-size: 14px; }
    .btn-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .section-title {
      font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em;
      color: var(--cyan); margin: 16px 0 8px; font-weight: 700;
    }
    .gate-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    input, select {
      background: #080e1a; border: 1px solid var(--border); color: var(--text);
      border-radius: 8px; padding: 7px 10px; font-size: 12px;
    }
    pre {
      background: #060a12; border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; overflow: auto; max-height: 280px; font-family: var(--mono);
      font-size: 11px; color: #cbd5e1; margin: 8px 0 0;
    }
    .tabs { display: flex; gap: 6px; margin-top: 14px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
    .tab-btn.active { border-color: var(--cyan); color: var(--cyan); background: rgba(34,211,238,0.1); }
    .event-item {
      padding: 9px 10px; border: 1px solid var(--border); border-radius: 8px;
      background: #09101f; margin-bottom: 8px; font-size: 12px;
    }
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(2,6,14,0.78);
      display: none; place-items: center; z-index: 50; padding: 16px;
    }
    .modal-backdrop.open { display: grid; }
    .modal {
      width: 100%; max-width: 520px; background: var(--panel);
      border: 1px solid var(--border); border-radius: 14px; padding: 20px;
    }
    .form-field { margin-bottom: 12px; }
    .form-field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    .form-field input, .form-field select { width: 100%; }
    .toast {
      position: fixed; bottom: 20px; right: 20px; z-index: 60;
      padding: 10px 14px; border-radius: 10px; font-size: 12px; font-weight: 600;
      border: 1px solid var(--cyan); background: #0b1628; color: #e2e8f0;
      display: none; max-width: 440px; box-shadow: 0 10px 30px rgba(0,0,0,0.45);
    }
    .toast.show { display: block; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <div class="logo">TC</div>
      <div>
        <h1>TrustChain ID &mdash; Machine KYC &amp; Reputation Oracle</h1>
        <small>Platform #3 &bull; W3C Ed25519 DID Registry &bull; Live AegisGate + A2A Clear Integration</small>
      </div>
    </div>
    <div class="header-actions">
      <span id="chainPill" class="pill info">Audit Chain: Checking...</span>
      <span id="backendPill" class="pill">Store: ...</span>
      <input id="apiTokenInput" type="password" placeholder="Optional API Token" style="width:155px" />
      <button onclick="verifyChainLive()">Verify Chain</button>
      <button class="primary" onclick="openRegisterModal()">+ Register Agent DID</button>
    </div>
  </header>

  <main>
    <section class="kpis">
      <div class="kpi">
        <div class="kpi-label">Registered Machine DIDs</div>
        <div id="kpiTotal" class="kpi-val">--</div>
        <div id="kpiStatusSplit" class="kpi-sub">Active / Killed / Revoked</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Mean Fleet Reputation</div>
        <div id="kpiMean" class="kpi-val">--</div>
        <div class="kpi-sub">Deterministic 0 &ndash; 1000 Scale</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Institutional + Verified</div>
        <div id="kpiHighTrust" class="kpi-val" style="color:var(--emerald)">--</div>
        <div class="kpi-sub">Score &ge; 700 Autonomous Escrow Ready</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Signed Audit Ledger</div>
        <div id="kpiEvents" class="kpi-val" style="color:var(--cyan)">--</div>
        <div id="kpiKeyId" class="kpi-sub mono">Registry Key: --</div>
      </div>
    </section>

    <section class="layout">
      <div class="card">
        <div class="card-head">
          <h2>Ed25519 Agent Identity Registry</h2>
          <div style="display:flex;gap:8px;align-items:center">
            <select id="tierFilter" onchange="renderTable()">
              <option value="ALL">All Tiers</option>
              <option value="INSTITUTIONAL">INSTITUTIONAL</option>
              <option value="VERIFIED">VERIFIED</option>
              <option value="PROVISIONAL">PROVISIONAL</option>
              <option value="WATCHLIST">WATCHLIST</option>
              <option value="RESTRICTED">RESTRICTED</option>
            </select>
            <button onclick="loadOverview()">Refresh</button>
          </div>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>Agent / DID</th>
                <th>Role &amp; Links</th>
                <th>Reputation (0-1000)</th>
                <th>Tier</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody id="agentsTbody"></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 id="inspectorTitle">Select an Agent to Inspect</h2>
          <span id="inspectorScorePill" class="pill info">-- / 1000</span>
        </div>
        <div class="card-body" id="inspectorBody">
          <p style="color:var(--muted);font-size:13px">Click any registered agent on the left to inspect its Ed25519 DID Document, deterministic reputation waterfall, live AegisGate/A2A Clear telemetry controls, and Escrow Gate verification.</p>
        </div>
      </div>
    </section>
  </main>

  <div id="registerModal" class="modal-backdrop">
    <div class="modal">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <h2 style="margin:0;font-size:16px">Register New Ed25519 Machine KYC Identity</h2>
        <button onclick="closeRegisterModal()">Close</button>
      </div>
      <div class="form-field">
        <label>Agent Name</label>
        <input id="regName" placeholder="e.g. Quant Arbitrage Executor" />
      </div>
      <div class="form-field">
        <label>Organization / Legal Entity</label>
        <input id="regOrg" placeholder="e.g. Citadel-Grade AI Capital" />
      </div>
      <div class="form-field" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div>
          <label>Role</label>
          <select id="regRole">
            <option value="HYBRID">HYBRID</option>
            <option value="BUYER">BUYER</option>
            <option value="SELLER">SELLER</option>
            <option value="GOVERNANCE">GOVERNANCE</option>
            <option value="ORACLE">ORACLE</option>
          </select>
        </div>
        <div>
          <label>Enterprise KYB Attested</label>
          <select id="regKyb">
            <option value="true">Yes (+20 KYB maturity)</option>
            <option value="false">No (500 cold-start floor)</option>
          </select>
        </div>
      </div>
      <div class="form-field">
        <label>Capabilities (comma-separated)</label>
        <input id="regCaps" value="a2a:escrow:create, a2a:escrow:settle, aegis:sql:read" />
      </div>
      <div class="form-field" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div>
          <label>AegisGate Agent ID (optional)</label>
          <input id="regAegisId" placeholder="agt-custom-01" />
        </div>
        <div>
          <label>A2A Clear Agent ID (optional)</label>
          <input id="regA2aId" placeholder="agent_custom_01" />
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px">
        <button onclick="closeRegisterModal()">Cancel</button>
        <button class="primary" onclick="submitRegister()">Generate Ed25519 DID</button>
      </div>
      <pre id="regResultBox" style="display:none"></pre>
    </div>
  </div>

  <div id="toast" class="toast"></div>

  <script>
    let state = { overview: null, selectedDid: null, activeTab: "audit", history: [], lastVerify: null, lastPassport: null };

    const tokenInput = document.getElementById("apiTokenInput");
    tokenInput.value = sessionStorage.getItem("tc_api_token") || "";
    tokenInput.addEventListener("input", () => sessionStorage.setItem("tc_api_token", tokenInput.value.trim()));

    function apiHeaders() {
      const h = { "Content-Type": "application/json" };
      const t = tokenInput.value.trim();
      if (t) h["Authorization"] = "Bearer " + t;
      return h;
    }

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(window.__tcToastTimer);
      window.__tcToastTimer = setTimeout(() => el.classList.remove("show"), 3600);
    }

    function scoreColor(score) {
      if (score >= 850) return "#10b981";
      if (score >= 700) return "#22d3ee";
      if (score >= 500) return "#3b82f6";
      if (score >= 300) return "#f59e0b";
      return "#f43f5e";
    }

    function esc(s) {
      return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
    }

    async function loadOverview() {
      const res = await fetch("/api/v1/overview");
      const data = await res.json();
      state.overview = data;

      document.getElementById("kpiTotal").textContent = data.totalAgents;
      document.getElementById("kpiStatusSplit").textContent =
        data.activeAgents + " Active · " + data.killedAgents + " Killed · " + data.revokedAgents + " Revoked";
      document.getElementById("kpiMean").textContent = data.meanReputationScore + " / 1000";
      document.getElementById("kpiHighTrust").textContent =
        (data.tierCounts.INSTITUTIONAL || 0) + (data.tierCounts.VERIFIED || 0);
      document.getElementById("kpiEvents").textContent = data.auditChain.totalEvents;
      document.getElementById("kpiKeyId").textContent = "Registry Key: " + data.registryKeyId;

      const chainPill = document.getElementById("chainPill");
      chainPill.className = "pill " + (data.auditChain.valid ? "ok" : "bad");
      chainPill.textContent = data.auditChain.valid
        ? "Audit Chain: VERIFIED (" + data.auditChain.signaturesVerified + " Ed25519 sigs)"
        : "Audit Chain: TAMPERED (#" + data.auditChain.brokenAtSeq + ")";

      document.getElementById("backendPill").textContent = "Store: " + String(data.dbBackend).toUpperCase();

      if (!state.selectedDid && data.agents.length > 0) {
        state.selectedDid = data.agents[0].did;
      }
      renderTable();
      if (state.selectedDid) {
        await loadHistoryAndRenderInspector(state.selectedDid);
      }
    }

    function renderTable() {
      const filter = document.getElementById("tierFilter").value;
      const tbody = document.getElementById("agentsTbody");
      const agents = (state.overview?.agents || []).filter((a) => filter === "ALL" || a.trustTier === filter);
      tbody.innerHTML = agents.map((a) => {
        const kyc = a.didDocument.machineKyc;
        const pct = Math.max(2, Math.min(100, Math.round(a.reputationScore / 10)));
        const sel = a.did === state.selectedDid ? "selected" : "";
        return '<tr class="agent-row ' + sel + '" onclick="selectAgent(\\'' + esc(a.did) + '\\')">' +
          '<td><div style="font-weight:700">' + esc(kyc.agentName) + (kyc.kybVerified ? ' <span class="badge tier-VERIFIED" style="font-size:9px">KYB</span>' : '') + '</div>' +
          '<div class="mono" style="color:var(--muted)">' + esc(a.did.slice(0, 38)) + '...</div></td>' +
          '<td><div>' + esc(kyc.agentRole) + '</div><div class="mono" style="color:var(--muted);font-size:11px">' +
          esc([kyc.aegisgateAgentId, kyc.a2aClearAgentId].filter(Boolean).join(" · ") || kyc.organization) + '</div></td>' +
          '<td><div class="mono" style="font-weight:700">' + a.reputationScore + ' / 1000</div>' +
          '<div class="score-bar-wrap"><div class="score-bar" style="width:' + pct + '%;background:' + scoreColor(a.reputationScore) + '"></div></div></td>' +
          '<td><span class="badge tier-' + esc(a.trustTier) + '">' + esc(a.trustTier) + '</span></td>' +
          '<td class="mono status-' + esc(a.status) + '" style="font-weight:700">' + esc(a.status) + '</td>' +
        '</tr>';
      }).join("");
    }

    async function selectAgent(did) {
      state.selectedDid = did;
      state.lastVerify = null;
      state.lastPassport = null;
      renderTable();
      await loadHistoryAndRenderInspector(did);
    }

    async function loadHistoryAndRenderInspector(did) {
      const res = await fetch("/api/v1/did/" + encodeURIComponent(did) + "/history?limit=25");
      if (res.ok) {
        const h = await res.json();
        state.history = h.events || [];
      }
      renderInspector();
    }

    function renderInspector() {
      const agent = (state.overview?.agents || []).find((a) => a.did === state.selectedDid);
      if (!agent) return;
      const b = agent.breakdown;
      const kyc = agent.didDocument.machineKyc;
      document.getElementById("inspectorTitle").textContent = kyc.agentName;
      const sp = document.getElementById("inspectorScorePill");
      sp.className = "pill " + (agent.reputationScore >= 500 && agent.status === "ACTIVE" ? "ok" : "bad");
      sp.textContent = agent.reputationScore + " / 1000 · " + agent.trustTier;

      const capBanner = b.hardCapApplied !== null
        ? '<div class="pill bad" style="display:block;border-radius:8px;margin-top:8px">HARD CIRCUIT BREAKER CAP (&le; ' + b.hardCapApplied + '): ' + esc(b.capReason) + '</div>'
        : "";

      const tabHtml = state.activeTab === "audit"
        ? state.history.map((ev) =>
            '<div class="event-item">' +
              '<div style="display:flex;justify-content:space-between;gap:8px">' +
                '<strong>#' + ev.seq + ' ' + esc(ev.source) + ' &bull; ' + esc(ev.eventType) + '</strong>' +
                '<span class="mono" style="color:' + (ev.scoreDelta >= 0 ? '#6ee7b7' : '#fda4af') + '">' +
                  (ev.scoreDelta >= 0 ? '+' : '') + ev.scoreDelta + ' (&rarr; ' + ev.newScore + ')' +
                '</span>' +
              '</div>' +
              '<div style="color:var(--muted);margin-top:3px">' + esc(ev.reason) + '</div>' +
              '<div class="mono" style="color:#64748b;font-size:10px;margin-top:4px">SHA-256: ' + esc(ev.eventHash.slice(0,28)) + '... &bull; Ed25519: ' + esc(ev.registrySignature.slice(0,22)) + '...</div>' +
            '</div>'
          ).join("")
        : '<pre>' + esc(JSON.stringify(agent.didDocument, null, 2)) + '</pre>';

      document.getElementById("inspectorBody").innerHTML =
        '<div class="mono" style="word-break:break-all;color:var(--cyan)">' + esc(agent.did) + '</div>' +
        '<div style="font-size:12px;color:var(--muted);margin-top:4px">Org: ' + esc(kyc.organization) + ' &bull; Ed25519 PubKey: <span class="mono">' + esc(agent.publicKeyHex.slice(0,20)) + '...</span></div>' +
        capBanner +
        '<div class="section-title">Reputation Score Waterfall (0 &ndash; 1000)</div>' +
        '<div class="waterfall">' +
          '<div class="wf-box"><span>Baseline</span><strong>' + b.baseline + '</strong></div>' +
          '<div class="wf-box"><span>AegisGate Gov</span><strong style="color:' + (b.governanceNet >= 0 ? '#6ee7b7' : '#fda4af') + '">' + (b.governanceNet >= 0 ? '+' : '') + b.governanceNet + '</strong></div>' +
          '<div class="wf-box"><span>A2A Commerce</span><strong style="color:' + (b.commerceNet >= 0 ? '#6ee7b7' : '#fda4af') + '">' + (b.commerceNet >= 0 ? '+' : '') + b.commerceNet + '</strong></div>' +
          '<div class="wf-box"><span>Maturity &amp; KYB</span><strong>+' + b.maturityBonus + '</strong></div>' +
          '<div class="wf-box"><span>Staleness Decay</span><strong>-' + b.inactivityDecay + '</strong></div>' +
          '<div class="wf-box"><span>Final Score</span><strong style="color:' + scoreColor(b.finalScore) + '">' + b.finalScore + '</strong></div>' +
        '</div>' +
        '<div class="section-title">Live Ecosystem Telemetry Controls (AegisGate &amp; A2A Clear)</div>' +
        '<div class="btn-grid">' +
          '<button class="success" onclick="emitEvent(\\'AEGISGATE\\',\\'AEGIS_ACTION_ALLOWED\\',25,0,\\'25 AST-verified AegisGate actions\\')">AegisGate: +25 Clean</button>' +
          '<button class="warn" onclick="emitEvent(\\'AEGISGATE\\',\\'AEGIS_ROLLBACK_TRIGGERED\\',1,0,\\'Emergency LIFO rollback triggered\\')">AegisGate: Rollback (-60)</button>' +
          '<button class="danger" onclick="emitEvent(\\'AEGISGATE\\',\\'AEGIS_KILL_SWITCH\\',1,0,\\'Rogue DROP TABLE triggered Kill-Switch\\')">AegisGate: KILL-SWITCH</button>' +
          '<button onclick="emitEvent(\\'AEGISGATE\\',\\'AEGIS_AGENT_REVIVED\\',1,0,\\'Security Admin reinstated agent\\')">Admin: Revive</button>' +
          '<button class="success" onclick="emitEvent(\\'A2A_CLEAR\\',\\'A2A_SETTLEMENT_SUCCESS\\',5,2500000000,\\'5 Groth16 PoE escrows settled ($2,500)\\')">A2A Clear: +5 Escrows ($2.5k)</button>' +
          '<button class="danger" onclick="emitEvent(\\'A2A_CLEAR\\',\\'A2A_PROOF_SLASHED\\',1,0,\\'Tampered Groth16 proof slashed\\')">A2A Clear: Slash Fraud (-180)</button>' +
        '</div>' +
        '<div class="section-title">A2A Clear Escrow Gate &mdash; Live verifyDID() &amp; Machine Passport</div>' +
        '<div class="gate-row">' +
          '<label style="font-size:12px;color:var(--muted)">Min Score:</label>' +
          '<input id="gateMinScore" type="number" value="500" min="0" max="1000" style="width:82px" />' +
          '<button class="primary" onclick="runVerifyGate()">Run verifyDID() Gate</button>' +
          '<button onclick="issuePassport()">Issue Ed25519 Passport</button>' +
        '</div>' +
        (state.lastVerify ? '<pre>' + esc(JSON.stringify({ valid: state.lastVerify.valid, authorized: state.lastVerify.authorized, status: state.lastVerify.status, reputationScore: state.lastVerify.reputationScore, trustTier: state.lastVerify.trustTier, checks: state.lastVerify.checks, reasons: state.lastVerify.reasons }, null, 2)) + '</pre>' : '') +
        (state.lastPassport ? '<pre>' + esc(JSON.stringify(state.lastPassport, null, 2)) + '</pre>' : '') +
        '<div class="tabs">' +
          '<button class="tab-btn ' + (state.activeTab === "audit" ? "active" : "") + '" onclick="switchTab(\\'audit\\')">Signed Audit Trail (' + state.history.length + ')</button>' +
          '<button class="tab-btn ' + (state.activeTab === "did" ? "active" : "") + '" onclick="switchTab(\\'did\\')">W3C DID Document (Ed25519)</button>' +
        '</div>' +
        '<div style="margin-top:10px">' + tabHtml + '</div>';
    }

    function switchTab(t) { state.activeTab = t; renderInspector(); }

    async function emitEvent(source, eventType, count, volumeMicroUsd, reason) {
      const res = await fetch("/api/v1/reputation/update", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          did: state.selectedDid,
          source,
          eventType,
          count,
          settlementVolumeMicroUsd: volumeMicroUsd,
          reason
        })
      });
      const json = await res.json();
      if (!res.ok) { showToast("Error: " + (json.error || res.status)); return; }
      showToast(eventType + " -> Score " + json.previousScore + " to " + json.newScore + " (" + (json.scoreDelta >= 0 ? "+" : "") + json.scoreDelta + ")");
      await loadOverview();
    }

    async function runVerifyGate() {
      const minScore = Number(document.getElementById("gateMinScore").value || 500);
      const res = await fetch("/api/v1/did/verify", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({ did: state.selectedDid, minReputationScore: minScore })
      });
      const json = await res.json();
      if (!res.ok) { showToast("Verify error: " + (json.error || res.status)); return; }
      state.lastVerify = json;
      showToast(json.authorized ? "ESCROW GATE ALLOWED (" + json.reputationScore + "/1000)" : "ESCROW GATE BLOCKED: " + (json.reasons[0] || ""));
      renderInspector();
    }

    async function issuePassport() {
      const res = await fetch("/api/v1/did/passport", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({ did: state.selectedDid, ttlSeconds: 300 })
      });
      const json = await res.json();
      if (!res.ok) { showToast("Passport error: " + (json.error || res.status)); return; }
      state.lastPassport = json;
      showToast("Issued Ed25519 Machine Passport " + json.passportId);
      renderInspector();
    }

    async function verifyChainLive() {
      const res = await fetch("/api/v1/audit/verify-chain", { headers: apiHeaders() });
      const json = await res.json();
      if (json.valid) {
        showToast("CRYPTOGRAPHIC AUDIT PASSED: " + json.totalEvents + " events, " + json.signaturesVerified + " Ed25519 sigs valid");
      } else {
        showToast("AUDIT FAILURE: " + (json.error || res.status));
      }
      await loadOverview();
    }

    function openRegisterModal() {
      document.getElementById("regResultBox").style.display = "none";
      document.getElementById("registerModal").classList.add("open");
    }
    function closeRegisterModal() { document.getElementById("registerModal").classList.remove("open"); }

    async function submitRegister() {
      const body = {
        agentName: document.getElementById("regName").value.trim(),
        organization: document.getElementById("regOrg").value.trim(),
        agentRole: document.getElementById("regRole").value,
        kybVerified: document.getElementById("regKyb").value === "true",
        capabilities: document.getElementById("regCaps").value.split(",").map((s) => s.trim()).filter(Boolean),
        aegisgateAgentId: document.getElementById("regAegisId").value.trim() || null,
        a2aClearAgentId: document.getElementById("regA2aId").value.trim() || null
      };
      const res = await fetch("/api/v1/agents/register", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify(body)
      });
      const json = await res.json();
      const box = document.getElementById("regResultBox");
      box.style.display = "block";
      box.textContent = JSON.stringify(json, null, 2);
      if (res.ok) {
        state.selectedDid = json.identity.did;
        showToast("Registered " + json.identity.did);
        await loadOverview();
      }
    }

    loadOverview();
  </script>
</body>
</html>`;
}
