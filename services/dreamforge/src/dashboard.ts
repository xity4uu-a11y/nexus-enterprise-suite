export function renderDreamForgeDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DreamForge — Synthetic Data &amp; Physics Simulation Foundry</title>
  <style>
    :root {
      --bg: #070a10;
      --panel: #0f1624;
      --panel-2: #162033;
      --border: #23324d;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --amber: #f59e0b;
      --orange: #fb923c;
      --cyan: #38bdf8;
      --green: #10b981;
      --red: #ef4444;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: radial-gradient(circle at top right, #23160a 0%, var(--bg) 52%);
      color: var(--text);
      min-height: 100vh;
      padding: 24px;
    }
    .container { max-width: 1400px; margin: 0 auto; }
    header {
      display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px;
      border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 22px;
    }
    .badge {
      font-size: 0.72rem; padding: 3px 9px; border-radius: 999px; font-weight: 600;
      background: rgba(245, 158, 11, 0.16); color: var(--amber); border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .badge-ok { background: rgba(16, 185, 129, 0.15); color: var(--green); border-color: rgba(16, 185, 129, 0.4); }
    .badge-cyan { background: rgba(56, 189, 248, 0.15); color: var(--cyan); border-color: rgba(56, 189, 248, 0.4); }
    .badge-danger { background: rgba(239, 68, 68, 0.15); color: var(--red); border-color: rgba(239, 68, 68, 0.4); }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 22px; }
    .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 15px; }
    .kpi-label { font-size: 0.75rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
    .kpi-value { font-size: 1.6rem; font-weight: 700; margin-top: 6px; color: #f8fafc; }
    .grid-2 { display: grid; grid-template-columns: 1.15fr 1fr; gap: 18px; margin-bottom: 18px; }
    @media (max-width: 980px) { .grid-2 { grid-template-columns: 1fr; } }
    .card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
    .card h2 { font-size: 1rem; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; }
    .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 10px; }
    input, select, button {
      background: var(--panel-2); color: var(--text); border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 11px; font-size: 0.85rem; width: 100%;
    }
    button { background: linear-gradient(135deg, #d97706, #ea580c); border: none; font-weight: 600; cursor: pointer; }
    button:hover { filter: brightness(1.1); }
    button.secondary { background: var(--panel-2); border: 1px solid var(--border); }
    svg#simSvg { width: 100%; height: 270px; background: #05080f; border: 1px solid var(--border); border-radius: 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.82rem; }
    th, td { text-align: left; padding: 9px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-size: 0.74rem; text-transform: uppercase; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.77rem; }
    .status-msg { margin-top: 8px; font-size: 0.82rem; color: var(--amber); min-height: 18px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1 style="font-size:1.55rem;display:flex;align-items:center;gap:10px;">
          DreamForge <span class="badge">Platform #7 · Synthetic Data &amp; Physics Moat</span>
        </h1>
        <div style="color:var(--muted);font-size:0.9rem;margin-top:4px;">
          Deterministic Seeded Robotics Physics · Synthetic RLVR Reasoning Traces · Merkle + Ed25519 Provenance · Enterprise Data Licensing
        </div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <span id="audit-badge" class="badge badge-ok">Provenance Ledger: Checking...</span>
        <button class="secondary" style="width:auto;padding:8px 14px;" onclick="refreshFoundry()">Refresh Foundry</button>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Signed Datasets</div><div class="kpi-value" id="kpi-datasets">-</div></div>
      <div class="kpi"><div class="kpi-label">Episodes / Frames</div><div class="kpi-value" id="kpi-episodes">-</div></div>
      <div class="kpi"><div class="kpi-label">Mean Quality Score</div><div class="kpi-value" id="kpi-quality" style="color:var(--green)">-</div></div>
      <div class="kpi"><div class="kpi-label">Data Licensing Volume</div><div class="kpi-value" id="kpi-revenue" style="color:var(--amber)">-</div></div>
      <div class="kpi"><div class="kpi-label">Creator Royalties (14.5%)</div><div class="kpi-value" id="kpi-royalty" style="color:var(--cyan)">-</div></div>
    </section>

    <div class="grid-2">
      <div class="card">
        <h2>Deterministic Physics Trajectory Visualizer <span id="viz-label" class="badge badge-cyan">Select Dataset</span></h2>
        <svg id="simSvg" viewBox="0 0 600 270"></svg>
        <div id="vizMeta" class="mono" style="margin-top:8px;color:var(--muted);"></div>
      </div>

      <div class="card">
        <h2>Run Deterministic Simulation Job</h2>
        <div class="form-row">
          <input id="dsName" placeholder="Dataset Name" value="Humanoid-Dexterous-Grasp-v3" />
          <select id="scenarioType">
            <option value="ROBOTICS_ARM_MANIPULATION">ROBOTICS_ARM_MANIPULATION</option>
            <option value="AUTONOMOUS_NAVIGATION_RIGID_BODY">AUTONOMOUS_NAVIGATION_RIGID_BODY</option>
            <option value="SYNTHETIC_REASONING_TRACE">SYNTHETIC_REASONING_TRACE</option>
          </select>
        </div>
        <div class="form-row">
          <input id="creatorDid" placeholder="Creator DID" value="did:trustchain:mainnet:RoboticsKinematicsAgent02" />
          <input id="seed" placeholder="Deterministic Seed (optional)" value="forge-2026-deterministic-01" />
        </div>
        <div class="form-row">
          <input id="episodes" type="number" min="1" max="100" value="12" placeholder="Episodes" />
          <button onclick="runSimulation()">Simulate &amp; Mint Provenance Dataset</button>
        </div>
        <div id="statusMsg" class="status-msg"></div>

        <h2 style="margin-top:16px;">Recent Commercial Data Licenses</h2>
        <table>
          <thead><tr><th>Enterprise Buyer</th><th>Tier</th><th>Contract Value</th><th>Treasury (85%)</th></tr></thead>
          <tbody id="licensesBody"></tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Provenance-Signed Synthetic Datasets (Ed25519 + SHA-256 Merkle Root)</h2>
      <table>
        <thead><tr><th>Dataset &amp; Scenario</th><th>Episodes</th><th>Quality</th><th>Merkle Root</th><th>Revenue</th><th>Actions</th></tr></thead>
        <tbody id="datasetsBody"></tbody>
      </table>
    </div>
  </div>

  <script>
    let latestData = null;
    function esc(s) {
      return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    }
    function fmtUsd(micro) {
      const usd = micro / 1e6;
      if (usd >= 1e6) return "$" + (usd / 1e6).toFixed(2) + "M";
      if (usd >= 1e3) return "$" + (usd / 1e3).toFixed(1) + "K";
      return "$" + usd.toFixed(2);
    }

    function renderVisualizer(ds) {
      document.getElementById("viz-label").textContent = ds.name;
      const svg = document.getElementById("simSvg");
      const meta = document.getElementById("vizMeta");
      const ep = ds.episodesPreview?.[0];
      if (!ep) { svg.innerHTML = ""; return; }

      if (ep.roboticsTrajectory?.length) {
        const pts = ep.roboticsTrajectory;
        const mapX = (x) => 300 + x * 190;
        const mapY = (y) => 175 - y * 130;
        const poly = pts.map((p) => mapX(p.endEffectorX).toFixed(1) + "," + mapY(p.endEffectorY).toFixed(1)).join(" ");
        const last = pts[pts.length - 1];
        const tx = mapX(last.targetX), ty = mapY(last.targetY);
        const fx = mapX(last.endEffectorX), fy = mapY(last.endEffectorY);
        svg.innerHTML =
          '<line x1="20" y1="' + mapY(-0.35) + '" x2="580" y2="' + mapY(-0.35) + '" stroke="#ef4444" stroke-dasharray="4 4" stroke-width="1.5" />' +
          '<text x="28" y="' + (mapY(-0.35) - 6) + '" fill="#ef4444" font-size="10">Workspace Safety Floor (y = -0.35m)</text>' +
          '<circle cx="300" cy="175" r="5" fill="#94a3b8" />' +
          '<polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="' + poly + '" />' +
          '<circle cx="' + tx + '" cy="' + ty + '" r="8" fill="none" stroke="#f59e0b" stroke-width="2" />' +
          '<circle cx="' + fx + '" cy="' + fy + '" r="5" fill="#10b981" />' +
          '<text x="' + (tx + 12) + '" y="' + ty + '" fill="#f59e0b" font-size="11">Target (' + last.targetX + 'm, ' + last.targetY + 'm)</text>';
        meta.textContent = "Episode #0 · Payload: " + ep.payloadKg + "kg · Final Tracking Error: " + last.trackingErrorM + "m · Merkle: " + ds.merkleRootSha256.slice(0, 20) + "...";
      } else if (ep.navigationTrajectory?.length) {
        const pts = ep.navigationTrajectory;
        const poly = pts.map((p) => (40 + p.x * 52).toFixed(1) + "," + (245 - p.y * 23).toFixed(1)).join(" ");
        svg.innerHTML = '<polyline fill="none" stroke="#10b981" stroke-width="2.5" points="' + poly + '" />';
        meta.textContent = "Navigation Episode #0 · Final Goal Distance: " + ep.physicsDriftMetric + "m · Merkle: " + ds.merkleRootSha256.slice(0, 20) + "...";
      } else if (ep.reasoningTrace) {
        const steps = ep.reasoningTrace.steps;
        svg.innerHTML = steps.map((st, idx) => {
          const y = 38 + idx * 78;
          return '<rect x="24" y="' + y + '" width="552" height="58" rx="8" fill="#111b2e" stroke="#f59e0b" stroke-width="1.2" />' +
            '<text x="38" y="' + (y + 22) + '" fill="#f59e0b" font-size="11" font-weight="700">Step ' + st.stepIndex + ' · ' + esc(st.toolInvocation) + '</text>' +
            '<text x="38" y="' + (y + 42) + '" fill="#cbd5e1" font-size="10">' + esc(st.observation.slice(0, 86)) + '</text>';
        }).join("");
        meta.textContent = "Synthetic RLVR Reasoning Trace · Reward: " + ep.rewardScore + "/100 · Merkle: " + ds.merkleRootSha256.slice(0, 20) + "...";
      }
    }

    async function refreshFoundry() {
      const res = await fetch("/api/v1/overview");
      const data = await res.json();
      latestData = data;
      document.getElementById("kpi-datasets").textContent = data.totalDatasets;
      document.getElementById("kpi-episodes").textContent = data.totalEpisodes + " / " + data.totalFrames;
      document.getElementById("kpi-quality").textContent = data.averageQualityScore + " / 100";
      document.getElementById("kpi-revenue").textContent = fmtUsd(data.totalLicensingVolumeMicroUsd);
      document.getElementById("kpi-royalty").textContent = fmtUsd(data.totalCreatorRoyaltiesMicroUsd);
      const badge = document.getElementById("audit-badge");
      badge.textContent = data.auditChainValid ? "Provenance Ledger: VALID (" + data.auditEntries + ")" : "Provenance Ledger: TAMPERED";
      badge.className = "badge " + (data.auditChainValid ? "badge-ok" : "badge-danger");

      document.getElementById("licensesBody").innerHTML = data.recentLicenses.map((l) =>
        '<tr><td><strong>' + esc(l.buyerOrg) + '</strong><div class="mono" style="color:var(--muted)">' + esc(l.datasetName) + '</div></td>' +
        '<td><span class="badge">' + esc(l.tier) + '</span></td>' +
        '<td class="mono">' + fmtUsd(l.feeMicroUsd) + '</td>' +
        '<td class="mono" style="color:var(--green)">' + fmtUsd(l.treasuryRevenueMicroUsd) + '</td></tr>'
      ).join("") || '<tr><td colspan="4" style="color:var(--muted)">No licenses issued yet.</td></tr>';

      document.getElementById("datasetsBody").innerHTML = data.datasets.map((d, idx) =>
        '<tr style="cursor:pointer" onclick="selectDataset(' + idx + ')">' +
        '<td><strong>' + esc(d.name) + '</strong><div class="mono" style="color:var(--amber)">' + esc(d.scenarioType) + ' · seed=' + esc(d.seed) + '</div></td>' +
        '<td>' + d.episodeCount + ' ep (' + d.totalFrames + ' frames)</td>' +
        '<td><span class="badge badge-ok">' + d.quality.overallQualityScore + '/100</span></td>' +
        '<td class="mono">' + esc(d.merkleRootSha256.slice(0, 16)) + '...</td>' +
        '<td class="mono">' + fmtUsd(d.totalRevenueMicroUsd) + ' (' + d.licenseCount + ')</td>' +
        '<td style="white-space:nowrap;">' +
          '<button class="secondary" style="width:auto;padding:4px 9px;font-size:0.74rem;margin-right:4px;" onclick="event.stopPropagation();licenseQuick(\\'' + esc(d.datasetId) + '\\')">License ($2.5M)</button>' +
          '<button class="secondary" style="width:auto;padding:4px 9px;font-size:0.74rem;" onclick="event.stopPropagation();verifyManifest(' + idx + ')">Verify Ed25519</button>' +
        '</td></tr>'
      ).join("") || '<tr><td colspan="6" style="color:var(--muted)">No datasets minted yet.</td></tr>';

      if (data.datasets.length > 0) renderVisualizer(data.datasets[0]);
    }

    function selectDataset(idx) {
      if (latestData?.datasets?.[idx]) renderVisualizer(latestData.datasets[idx]);
    }

    async function runSimulation() {
      const msg = document.getElementById("statusMsg");
      msg.textContent = "Running deterministic physics simulation & computing Merkle root...";
      const res = await fetch("/api/v1/simulations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: document.getElementById("dsName").value.trim(),
          scenarioType: document.getElementById("scenarioType").value,
          creatorDid: document.getElementById("creatorDid").value.trim(),
          seed: document.getElementById("seed").value.trim() || undefined,
          episodeCount: Number(document.getElementById("episodes").value || 12),
        }),
      });
      const out = await res.json();
      msg.textContent = res.ok
        ? "Minted " + out.datasetId + " · Quality " + out.quality.overallQualityScore + "/100 · Merkle " + out.merkleRootSha256.slice(0, 16) + "..."
        : "Error: " + (out.error || res.status);
      await refreshFoundry();
    }

    async function licenseQuick(datasetId) {
      const res = await fetch("/api/v1/datasets/" + encodeURIComponent(datasetId) + "/license", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buyerOrg: "Enterprise Frontier AI Partner",
          buyerDid: "did:trustchain:mainnet:FrontierBuyer" + Math.floor(Math.random() * 900 + 100),
          tier: "ENTERPRISE_AI_LAB",
        }),
      });
      const out = await res.json();
      document.getElementById("statusMsg").textContent = res.ok
        ? "Issued License " + out.licenseId + " (" + fmtUsd(out.feeMicroUsd) + " -> Treasury " + fmtUsd(out.treasuryRevenueMicroUsd) + ")"
        : "License error: " + (out.error || res.status);
      await refreshFoundry();
    }

    async function verifyManifest(idx) {
      const ds = latestData?.datasets?.[idx];
      if (!ds) return;
      const res = await fetch("/api/v1/provenance/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manifest: ds.manifest }),
      });
      const out = await res.json();
      document.getElementById("statusMsg").textContent =
        "Manifest " + ds.datasetId + " Ed25519 signature: " + (out.valid ? "VERIFIED VALID" : "INVALID");
    }

    refreshFoundry();
  </script>
</body>
</html>`;
}
