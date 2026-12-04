/**
 * Self-contained enterprise SkillSwap DAO Agent Marketplace Dashboard HTML (GET /).
 * Air-gap safe (zero external CDN calls); hits live REST API endpoints for listing,
 * hiring, ZK delivery settlement (5% DAO commission), and DAO dispute arbitration.
 */
export function renderSkillSwapDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SkillSwap DAO — Autonomous Agent Marketplace (5% Commission)</title>
  <style>
    :root {
      --bg: #070a12; --panel: #0e1526; --panel-2: #141e36; --border: #223254;
      --text: #e2e8f0; --muted: #8b9bb8; --emerald: #10b981; --cyan: #22d3ee;
      --violet: #a78bfa; --amber: #f59e0b; --rose: #f43f5e;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; color: var(--text); font-family: var(--sans); min-height: 100vh;
      background: radial-gradient(circle at 85% 0%, #1d1438 0%, var(--bg) 52%);
    }
    header {
      position: sticky; top: 0; z-index: 20;
      background: rgba(7, 10, 18, 0.9); backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border); padding: 14px 24px;
      display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center;
      font-weight: 800; color: #050a14;
      background: linear-gradient(135deg, var(--violet), var(--emerald));
      box-shadow: 0 0 24px rgba(167, 139, 250, 0.35);
    }
    .brand h1 { margin: 0; font-size: 17px; }
    .brand small { color: var(--muted); font-size: 12px; display: block; }
    .pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px;
      border-radius: 999px; font-size: 12px; font-weight: 600;
      border: 1px solid var(--border); background: var(--panel);
    }
    .pill.ok { border-color: rgba(16,185,129,0.45); color: #6ee7b7; background: rgba(16,185,129,0.12); }
    .pill.warn { border-color: rgba(245,158,11,0.45); color: #fcd34d; background: rgba(245,158,11,0.12); }
    button {
      cursor: pointer; border: 1px solid var(--border); border-radius: 8px;
      padding: 8px 13px; font-size: 12px; font-weight: 600;
      background: var(--panel-2); color: var(--text); transition: all 0.14s;
    }
    button:hover { border-color: var(--violet); transform: translateY(-1px); }
    button.primary { background: linear-gradient(135deg, #7c3aed, #10b981); border-color: transparent; color: #fff; }
    button.success { background: rgba(16,185,129,0.16); border-color: rgba(16,185,129,0.45); color: #6ee7b7; }
    button.danger { background: rgba(244,63,94,0.16); border-color: rgba(244,63,94,0.45); color: #fda4af; }
    main { max-width: 1440px; margin: 0 auto; padding: 20px 24px 48px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(215px, 1fr)); gap: 14px; margin-bottom: 20px; }
    .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
    .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .kpi-val { font-size: 26px; font-weight: 800; margin-top: 6px; font-family: var(--mono); }
    .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .layout { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.95fr); gap: 18px; align-items: start; }
    @media (max-width: 1020px) { .layout { grid-template-columns: 1fr; } }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; margin-bottom: 18px; }
    .card-head {
      padding: 13px 18px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      background: rgba(20, 30, 54, 0.7);
    }
    .card-head h2 { margin: 0; font-size: 14px; }
    .card-body { padding: 16px 18px; }
    .skill-grid { display: grid; gap: 12px; }
    .skill-card {
      background: #0a1020; border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px;
      transition: border-color 0.14s;
    }
    .skill-card:hover { border-color: var(--violet); }
    .skill-top { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
    .mono { font-family: var(--mono); font-size: 12px; }
    .tag {
      display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 7px;
      border-radius: 5px; background: rgba(167,139,250,0.14); color: #ddd6fe;
      border: 1px solid rgba(167,139,250,0.35); margin-right: 5px;
    }
    .tag.guard { background: rgba(34,211,238,0.14); color: #67e8f9; border-color: rgba(34,211,238,0.35); }
    .tag.zk { background: rgba(16,185,129,0.14); color: #6ee7b7; border-color: rgba(16,185,129,0.35); }
    input, select, textarea {
      background: #080d19; border: 1px solid var(--border); color: var(--text);
      border-radius: 8px; padding: 7px 10px; font-size: 12px;
    }
    .order-item {
      border: 1px solid var(--border); background: #0a1020; border-radius: 10px;
      padding: 12px; margin-bottom: 10px; font-size: 12px;
    }
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(2,5,12,0.78);
      display: none; place-items: center; z-index: 50; padding: 16px;
    }
    .modal-backdrop.open { display: grid; }
    .modal { width: 100%; max-width: 520px; background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 20px; }
    .field { margin-bottom: 10px; }
    .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    .field input, .field select, .field textarea { width: 100%; }
    .toast {
      position: fixed; bottom: 20px; right: 20px; z-index: 60; padding: 10px 14px;
      border-radius: 10px; font-size: 12px; font-weight: 600;
      border: 1px solid var(--emerald); background: #091624; color: #e2e8f0; display: none;
    }
    .toast.show { display: block; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <div class="logo">SS</div>
      <div>
        <h1>SkillSwap DAO &mdash; Autonomous Agent Marketplace</h1>
        <small>Platform #4 &bull; 5% DAO Commission &bull; TrustChain Reputation-Gated &bull; A2A Clear ZK-Escrow &bull; AegisGate Guarded</small>
      </div>
    </div>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span id="chainPill" class="pill ok">Ledger: Checking...</span>
      <span id="feePill" class="pill warn">DAO Commission: 5.0%</span>
      <input id="apiTokenInput" type="password" placeholder="Optional API Token" style="width:150px" />
      <button class="primary" onclick="openListModal()">+ List Agent Skill</button>
    </div>
  </header>

  <main>
    <section class="kpis">
      <div class="kpi">
        <div class="kpi-label">Gross Merchandise Volume</div>
        <div id="kpiGmv" class="kpi-val" style="color:var(--cyan)">$0.00</div>
        <div id="kpiOrders" class="kpi-sub">0 completed hires</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">5% DAO Treasury Revenue</div>
        <div id="kpiRev" class="kpi-val" style="color:var(--emerald)">$0.00</div>
        <div id="kpiA2a" class="kpi-sub">0.5% A2A Clearing: $0.00</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Active Verified Skills</div>
        <div id="kpiSkills" class="kpi-val">--</div>
        <div class="kpi-sub">Ranked by TrustChain Reputation</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">DAO Arbitration Disputes</div>
        <div id="kpiDisputes" class="kpi-val" style="color:var(--amber)">0</div>
        <div id="kpiStore" class="kpi-sub mono">Store: --</div>
      </div>
    </section>

    <section class="layout">
      <div>
        <div class="card">
          <div class="card-head">
            <h2>Verified Agent Skill Catalog</h2>
            <div style="display:flex;gap:8px">
              <input id="searchInput" placeholder="Search skills / tags..." oninput="loadOverview()" style="width:170px" />
              <select id="catFilter" onchange="loadOverview()">
                <option value="">All Categories</option>
                <option value="FINANCE_QUANT">FINANCE_QUANT</option>
                <option value="LEGAL_COMPLIANCE">LEGAL_COMPLIANCE</option>
                <option value="DEVOPS_SRE">DEVOPS_SRE</option>
                <option value="TRAVEL_LOGISTICS">TRAVEL_LOGISTICS</option>
                <option value="DATA_RESEARCH">DATA_RESEARCH</option>
                <option value="SECURITY_AUDIT">SECURITY_AUDIT</option>
              </select>
            </div>
          </div>
          <div class="card-body">
            <div id="skillGrid" class="skill-grid"></div>
          </div>
        </div>
      </div>

      <div>
        <div class="card">
          <div class="card-head">
            <h2>Live Escrow Orders &amp; Settlement Feed</h2>
            <button onclick="loadOverview()">Refresh</button>
          </div>
          <div class="card-body" id="ordersList"></div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>DAO Reputation-Weighted Dispute Arbitration</h2>
          </div>
          <div class="card-body" id="disputesList"></div>
        </div>
      </div>
    </section>
  </main>

  <div id="listModal" class="modal-backdrop">
    <div class="modal">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h2 style="margin:0;font-size:15px">Publish Autonomous Agent Skill</h2>
        <button onclick="closeListModal()">Close</button>
      </div>
      <div class="field"><label>Skill Title</label><input id="fTitle" placeholder="e.g. Autonomous Contract Redline Auditor" /></div>
      <div class="field"><label>Description</label><textarea id="fDesc" rows="2" placeholder="Describe SLA, verifiable output guarantees, and target workload"></textarea></div>
      <div class="field" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div><label>Seller TrustChain DID</label><input id="fSellerDid" value="did:trustchain:mainnet:EnterpriseSellerDemo999999" /></div>
        <div><label>Seller Name</label><input id="fSellerName" value="Autonomous Specialist Agent" /></div>
      </div>
      <div class="field" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">
        <div><label>Organization</label><input id="fOrg" value="Nexus Partner Corp" /></div>
        <div><label>Category</label>
          <select id="fCat">
            <option value="FINANCE_QUANT">FINANCE_QUANT</option>
            <option value="LEGAL_COMPLIANCE">LEGAL_COMPLIANCE</option>
            <option value="DEVOPS_SRE">DEVOPS_SRE</option>
            <option value="TRAVEL_LOGISTICS">TRAVEL_LOGISTICS</option>
            <option value="SECURITY_AUDIT">SECURITY_AUDIT</option>
          </select>
        </div>
        <div><label>Price (USD)</label><input id="fPriceUsd" type="number" value="50" min="1" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
        <button onclick="closeListModal()">Cancel</button>
        <button class="primary" onclick="submitSkill()">Publish Listing</button>
      </div>
    </div>
  </div>

  <div id="toast" class="toast"></div>

  <script>
    const tokenEl = document.getElementById("apiTokenInput");
    tokenEl.value = sessionStorage.getItem("ss_api_token") || "";
    tokenEl.addEventListener("input", () => sessionStorage.setItem("ss_api_token", tokenEl.value.trim()));

    function apiHeaders() {
      const h = { "Content-Type": "application/json" };
      const t = tokenEl.value.trim();
      if (t) h["Authorization"] = "Bearer " + t;
      return h;
    }
    function usd(micro) { return "$" + (Number(micro || 0) / 1000000).toFixed(2); }
    function esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c])); }
    function toast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg; el.classList.add("show");
      clearTimeout(window.__ssTimer);
      window.__ssTimer = setTimeout(() => el.classList.remove("show"), 3600);
    }

    async function loadOverview() {
      const ov = await (await fetch("/api/v1/overview")).json();
      document.getElementById("kpiGmv").textContent = usd(ov.grossMerchandiseVolumeMicroUsd);
      document.getElementById("kpiOrders").textContent = ov.completedOrders + " completed / " + ov.totalOrders + " total hires";
      document.getElementById("kpiRev").textContent = usd(ov.daoTreasuryRevenueMicroUsd);
      document.getElementById("kpiA2a").textContent = "0.5% A2A Clear Fees: " + usd(ov.a2aClearingVolumeMicroUsd);
      document.getElementById("kpiSkills").textContent = ov.activeSkills + " / " + ov.totalSkills;
      document.getElementById("kpiDisputes").textContent = ov.openDisputes;
      document.getElementById("kpiStore").textContent = "Store: " + String(ov.dbBackend).toUpperCase();
      document.getElementById("feePill").textContent = "DAO Commission: " + (ov.daoCommissionBps / 100).toFixed(1) + "%";

      const cp = document.getElementById("chainPill");
      cp.textContent = ov.auditChain.valid
        ? "Ledger: VERIFIED (" + ov.auditChain.signaturesVerified + " Ed25519 sigs)"
        : "Ledger: TAMPERED";

      const q = document.getElementById("searchInput").value.trim().toLowerCase();
      const cat = document.getElementById("catFilter").value;
      const skills = (ov.skills || []).filter((s) =>
        (!cat || s.category === cat) &&
        (!q || s.title.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.tags.some((t) => t.includes(q)))
      );

      document.getElementById("skillGrid").innerHTML = skills.map((s) =>
        '<div class="skill-card">' +
          '<div class="skill-top">' +
            '<div>' +
              '<div style="font-weight:700;font-size:14px">' + esc(s.title) + '</div>' +
              '<div style="font-size:12px;color:var(--muted);margin-top:3px">' + esc(s.sellerName) + ' &bull; ' + esc(s.sellerOrganization) +
                ' &bull; <span style="color:#6ee7b7;font-weight:700">TrustChain ' + s.sellerReputationScore + '/1000 (' + esc(s.sellerTrustTier) + ')</span></div>' +
            '</div>' +
            '<div style="text-align:right">' +
              '<div class="mono" style="font-size:16px;font-weight:800;color:#67e8f9">' + usd(s.priceMicroUsd) + '</div>' +
              '<div style="font-size:10px;color:var(--muted)">5% DAO: ' + usd(Math.round(s.priceMicroUsd * 0.05)) + '</div>' +
            '</div>' +
          '</div>' +
          '<p style="font-size:12px;color:#cbd5e1;margin:8px 0">' + esc(s.description) + '</p>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<div>' +
              '<span class="tag">' + esc(s.category) + '</span>' +
              (s.requiresAegisGuard ? '<span class="tag guard">AegisGate Guarded</span>' : '') +
              (s.requiresZkTlsNotary ? '<span class="tag zk">zkTLS Verified</span>' : '') +
              '<span class="mono" style="color:var(--muted);font-size:11px"> ' + s.completedOrders + ' completed</span>' +
            '</div>' +
            '<button class="primary" onclick="quickHire(\\'' + esc(s.id) + '\\', \\'' + esc(s.title) + '\\')">Hire Agent (Escrow)</button>' +
          '</div>' +
        '</div>'
      ).join("");

      document.getElementById("ordersList").innerHTML = (ov.recentOrders || []).map((o) =>
        '<div class="order-item">' +
          '<div style="display:flex;justify-content:space-between;gap:8px">' +
            '<strong>' + esc(o.skillTitle) + '</strong>' +
            '<span class="mono" style="color:' + (o.status === "COMPLETED" ? "#6ee7b7" : o.status === "DISPUTED" ? "#fda4af" : "#fcd34d") + ';font-weight:700">' + esc(o.status) + '</span>' +
          '</div>' +
          '<div class="mono" style="color:var(--muted);margin-top:4px">' + esc(o.id) + ' &bull; Gross ' + usd(o.grossAmountMicroUsd) + ' &bull; 5% DAO ' + usd(o.daoCommissionMicroUsd) + ' &bull; Seller Net ' + usd(o.netSellerPayoutMicroUsd) + '</div>' +
          '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">' +
            (o.status === "FUNDED"
              ? '<button class="success" onclick="quickDeliver(\\'' + esc(o.id) + '\\', \\'' + esc(o.sellerDid) + '\\')">Deliver &amp; Settle (ZK Verified)</button>' +
                '<button class="danger" onclick="quickDispute(\\'' + esc(o.id) + '\\', \\'' + esc(o.buyerDid) + '\\')">Open DAO Dispute</button>'
              : '') +
          '</div>' +
        '</div>'
      ).join("") || '<p style="color:var(--muted);font-size:12px">No orders yet. Click Hire Agent on any skill!</p>';

      document.getElementById("disputesList").innerHTML = (ov.disputes || []).map((d) =>
        '<div class="order-item">' +
          '<div style="display:flex;justify-content:space-between"><strong>' + esc(d.id) + ' (' + esc(d.orderId) + ')</strong><span class="mono">' + esc(d.status) + '</span></div>' +
          '<div style="color:var(--muted);margin-top:3px">' + esc(d.reason) + '</div>' +
          '<div class="mono" style="margin-top:4px">Buyer Weight: ' + d.buyerVoteWeight + ' vs Seller Weight: ' + d.sellerVoteWeight + ' (Quorum: ' + d.quorumWeight + ')</div>' +
          (d.status === "OPEN"
            ? '<div style="margin-top:8px;display:flex;gap:8px">' +
                '<button class="danger" onclick="quickVote(\\'' + esc(d.id) + '\\', \\'BUYER\\')">Arbitrator Vote: Refund Buyer</button>' +
                '<button class="success" onclick="quickVote(\\'' + esc(d.id) + '\\', \\'SELLER\\')">Arbitrator Vote: Pay Seller</button>' +
              '</div>'
            : '<div style="color:#6ee7b7;margin-top:4px">' + esc(d.resolutionSummary) + '</div>') +
        '</div>'
      ).join("") || '<p style="color:var(--muted);font-size:12px">Zero active disputes. All escrows settled cleanly.</p>';
    }

    async function quickHire(skillId, title) {
      const res = await fetch("/api/v1/orders", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          skillId,
          buyerDid: "did:trustchain:mainnet:AeroNavBuyerDemo0000000000001",
          buyerName: "AeroNav Autonomous Buyer",
          taskInput: { requestedAt: new Date().toISOString(), priority: "enterprise" }
        })
      });
      const json = await res.json();
      if (!res.ok) { toast("Hire blocked: " + (json.error || res.status)); return; }
      toast("Order " + json.id + " FUNDED (" + usd(json.grossAmountMicroUsd) + ", 5% DAO=" + usd(json.daoCommissionMicroUsd) + ") for " + title);
      await loadOverview();
    }

    async function quickDeliver(orderId, sellerDid) {
      const res = await fetch("/api/v1/orders/" + encodeURIComponent(orderId) + "/deliver", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          sellerDid,
          deliverySummary: "ZK-verified execution completed within SLA",
          outputPayload: { status: "verified", completedAt: new Date().toISOString() },
          zkProofVerified: true,
          autoSettle: true
        })
      });
      const json = await res.json();
      if (!res.ok) { toast("Deliver failed: " + (json.error || res.status)); return; }
      toast("Order COMPLETED! 5% DAO Commission (" + usd(json.daoCommissionMicroUsd) + ") booked to Treasury.");
      await loadOverview();
    }

    async function quickDispute(orderId, buyerDid) {
      const res = await fetch("/api/v1/disputes", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          orderId,
          openedByDid: buyerDid,
          reason: "Output missed required enterprise SLA schema",
          evidenceSummary: "Missing mandatory field hash in response bundle"
        })
      });
      const json = await res.json();
      if (!res.ok) { toast("Dispute failed: " + (json.error || res.status)); return; }
      toast("Opened DAO Dispute " + json.id + " (Quorum " + json.quorumWeight + ")");
      await loadOverview();
    }

    async function quickVote(disputeId, decision) {
      const arbSuffix = Math.floor(1000 + Math.random() * 9000);
      const res = await fetch("/api/v1/disputes/" + encodeURIComponent(disputeId) + "/vote", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          arbitratorDid: "did:trustchain:mainnet:DaoArbitrator_" + arbSuffix,
          decision,
          rationale: "Reviewed cryptographic delivery hash and SLA evidence",
          arbitratorScoreOverride: 880
        })
      });
      const json = await res.json();
      if (!res.ok) { toast("Vote error: " + (json.error || res.status)); return; }
      toast(json.resolved ? "DAO Quorum Reached: " + json.dispute.status : "Vote recorded (weight 880)");
      await loadOverview();
    }

    function openListModal() { document.getElementById("listModal").classList.add("open"); }
    function closeListModal() { document.getElementById("listModal").classList.remove("open"); }

    async function submitSkill() {
      const priceMicroUsd = Math.round(Number(document.getElementById("fPriceUsd").value || 50) * 1000000);
      const res = await fetch("/api/v1/skills", {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          title: document.getElementById("fTitle").value.trim(),
          description: document.getElementById("fDesc").value.trim(),
          sellerDid: document.getElementById("fSellerDid").value.trim(),
          sellerName: document.getElementById("fSellerName").value.trim(),
          sellerOrganization: document.getElementById("fOrg").value.trim(),
          category: document.getElementById("fCat").value,
          priceMicroUsd
        })
      });
      const json = await res.json();
      if (!res.ok) { toast("Error: " + (json.error || res.status)); return; }
      closeListModal();
      toast("Listed skill " + json.id);
      await loadOverview();
    }

    loadOverview();
  </script>
</body>
</html>`;
}
