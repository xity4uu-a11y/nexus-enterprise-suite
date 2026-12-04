import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import {
  NexusDepinNode,
  verifyReceiptSignature,
  verifyZkTlsAttestation,
} from "../../nexus-node/src/index";
import { NexusDepinRouter, type RouteBrowseResponse } from "../src/index";

describe("DePIN Phase 1: 5-Node Decentralized Network, Geo-Routing, 3-Node Consensus & Slashing", () => {
  let targetPortal: http.Server;
  let targetUrl = "";
  let router: NexusDepinRouter;
  let routerUrl = "";
  const nodes: NexusDepinNode[] = [];
  const reputationMap = new Map<string, number>();
  const slashReports: Array<{ did: string; reason: string }> = [];

  before(async () => {
    targetPortal = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html><head><title>Global Market Oracle</title></head><body><h1>BTC/USD: $104,250.00</h1><p>Path: ${req.url}</p></body></html>`
      );
    });
    await new Promise<void>((r) => targetPortal.listen(0, "127.0.0.1", r));
    targetUrl = `http://127.0.0.1:${(targetPortal.address() as AddressInfo).port}/quote`;

    router = new NexusDepinRouter({
      minReputationScore: 500,
      minCollateralBondMicroUsd: 1_000_000_000, // $1,000
      staleAfterMs: 60_000,
      cacheTtlMs: 10_000,
      slashReputationPenalty: 450,
      slashCollateralBps: 5000, // 50% collateral burn
      reputationOracle: {
        getReputation: async (did) => reputationMap.get(did) ?? 820,
        reportSlashing: async ({ did, reason }) => {
          slashReports.push({ did, reason });
        },
      },
    });
    routerUrl = await router.listen(0, "127.0.0.1");

    // Spin up 5 REAL independent HTTP DePIN nodes across 5 global regions
    const geoSpecs = [
      { region: "us-east", country: "US", city: "New York", lat: 40.7128, lon: -74.006, bond: 10_000_000_000, rep: 880 },
      { region: "us-west", country: "US", city: "San Francisco", lat: 37.7749, lon: -122.4194, bond: 8_000_000_000, rep: 840 },
      { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821, bond: 12_000_000_000, rep: 910 },
      { region: "eu-west", country: "GB", city: "London", lat: 51.5074, lon: -0.1278, bond: 9_000_000_000, rep: 860 },
      { region: "ap-south", country: "SG", city: "Singapore", lat: 1.3521, lon: 103.8198, bond: 11_000_000_000, rep: 890 },
    ];

    for (const spec of geoSpecs) {
      const n = new NexusDepinNode({
        geo: { region: spec.region, country: spec.country, city: spec.city, lat: spec.lat, lon: spec.lon },
        collateralBondMicroUsd: spec.bond,
        allowLocalhost: true,
      });
      await n.listen(0, "127.0.0.1");
      reputationMap.set(n.identity.nodeDid, spec.rep);
      const reg = await n.registerWithRouter(routerUrl);
      assert.equal(reg.status, 201, `Node ${spec.city} failed to register: ${JSON.stringify(reg.body)}`);
      nodes.push(n);
    }
  });

  after(async () => {
    for (const n of nodes) await n.close();
    await router.close();
    await new Promise<void>((r) => targetPortal.close(() => r()));
  });

  test("1. Heartbeat broadcast, Node Discovery & Anti-Sybil PoPA + Low-Reputation Rejection", async () => {
    // Every node sends an Ed25519-signed heartbeat and router increments heartbeatCount
    for (const n of nodes) {
      const hbRes = await n.sendHeartbeat(routerUrl);
      assert.equal(hbRes.status, 200);
      const rec = router.getNode(n.identity.nodeDid)!;
      assert.equal(rec.heartbeatCount, 2);
      assert.equal(rec.status, "ACTIVE");
    }

    const listRes = await fetch(`${routerUrl}/nodes`);
    const listJson = (await listRes.json()) as { nodes: unknown[] };
    assert.equal(listJson.nodes.length, 5);

    // Sybil attacker trying to reuse Frankfurt node's PoPA hash MUST be rejected 409 SYBIL_POPA_DUPLICATE!
    const sybilClone = new NexusDepinNode({
      geo: { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.11, lon: 8.68 },
      popaProofHash: nodes[2]!.popaProofHash,
      collateralBondMicroUsd: 5_000_000_000,
    });
    await sybilClone.listen(0, "127.0.0.1");
    try {
      const sybilReg = await sybilClone.registerWithRouter(routerUrl);
      assert.equal(sybilReg.status, 409);
      assert.equal((sybilReg.body as { code: string }).code, "SYBIL_POPA_DUPLICATE");
    } finally {
      await sybilClone.close();
    }

    // Low-reputation node (<= 500) MUST be rejected 403 REPUTATION_TOO_LOW!
    const lowRepNode = new NexusDepinNode({
      geo: { region: "us-east", country: "US", city: "Boston", lat: 42.36, lon: -71.05 },
      collateralBondMicroUsd: 5_000_000_000,
    });
    await lowRepNode.listen(0, "127.0.0.1");
    reputationMap.set(lowRepNode.identity.nodeDid, 420);
    try {
      const lowReg = await lowRepNode.registerWithRouter(routerUrl);
      assert.equal(lowReg.status, 403);
      assert.equal((lowReg.body as { code: string }).code, "REPUTATION_TOO_LOW");
    } finally {
      await lowRepNode.close();
    }
  });

  test("2. Geo-Routing Accuracy + Ed25519 DID & zkTLS Proof Verification + Cache Hit", async () => {
    // Client near Frankfurt -> MUST select Frankfurt node!
    const euRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?q=eu`,
        clientGeo: { region: "eu-central", lat: 50.11, lon: 8.68 },
        allowLocalhost: true,
      }),
    });
    assert.equal(euRes.status, 200);
    const euOut = (await euRes.json()) as RouteBrowseResponse;
    assert.equal(euOut.winningNodeDid, nodes[2]!.identity.nodeDid, "Frankfurt client must route to Frankfurt node");
    assert.equal(euOut.selectedNodes[0]?.verifiedReceipt, true);
    assert.equal(euOut.selectedNodes[0]?.verifiedZkTls, true);

    // Double-check receipt & zkTLS signatures independently
    assert.equal(verifyReceiptSignature(euOut.winningResponse.receipt).valid, true);
    assert.equal(
      verifyZkTlsAttestation(euOut.winningResponse.zkTlsProof, {
        targetOrigin: new URL(targetUrl).origin,
        domSha256: euOut.winningResponse.page.domSha256,
        nodeDid: nodes[2]!.identity.nodeDid,
        nodePublicKeyHex: nodes[2]!.identity.publicKeyHex,
      }).valid,
      true
    );

    // Immediate repeat query hits Cache Layer (<1ms)!
    const cachedRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?q=eu`,
        clientGeo: { region: "eu-central", lat: 50.11, lon: 8.68 },
        allowLocalhost: true,
      }),
    });
    const cachedOut = (await cachedRes.json()) as RouteBrowseResponse;
    assert.equal(cachedOut.cacheHit, true);

    // Client near Singapore -> MUST select Singapore node!
    const sgRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?q=sg`,
        clientGeo: { region: "ap-south", lat: 1.35, lon: 103.82 },
        allowLocalhost: true,
      }),
    });
    const sgOut = (await sgRes.json()) as RouteBrowseResponse;
    assert.equal(sgOut.winningNodeDid, nodes[4]!.identity.nodeDid, "Singapore client must route to Singapore node");

    // Client near New York -> MUST select New York node!
    const nyRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?q=ny`,
        clientGeo: { region: "us-east", lat: 40.71, lon: -74.0 },
        allowLocalhost: true,
      }),
    });
    const nyOut = (await nyRes.json()) as RouteBrowseResponse;
    assert.equal(nyOut.winningNodeDid, nodes[0]!.identity.nodeDid, "New York client must route to New York node");
  });

  test("3. Malicious Node Byzantine Fault: 3-Node Consensus catches forged data, slashes Reputation & burns 50% Collateral Bond", async () => {
    // Turn London node (nodes[3], top-3 closest to EU client alongside Frankfurt & NYC) MALICIOUS!
    const maliciousNode = nodes[3]!;
    maliciousNode.simulateMaliciousTamper = true;

    const beforeRec = router.getNode(maliciousNode.identity.nodeDid)!;
    const bondBefore = beforeRec.collateralBondMicroUsd; // $9,000
    const repBefore = beforeRec.reputationScore; // 860

    const sensitiveRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?sensitive=1`,
        clientGeo: { region: "eu-central", lat: 50.11, lon: 8.68 },
        sensitive: true,
        bypassCache: true,
        allowLocalhost: true,
      }),
    });
    assert.equal(sensitiveRes.status, 200);
    const out = (await sensitiveRes.json()) as RouteBrowseResponse;

    // 2-of-3 honest majority reaches consensus and returns authentic oracle title (NOT forged!)
    assert.equal(out.consensusMode, "MULTI_NODE_QUORUM");
    assert.equal(out.quorumRequired, 3);
    assert.equal(out.quorumAgreed, 2);
    assert.equal(out.winningResponse.page.title, "Global Market Oracle");
    assert.doesNotMatch(out.winningResponse.page.textExcerpt, /FAKE PRICE/);

    // Malicious node MUST be slashed & evicted!
    assert.equal(out.slashedNodes.length, 1);
    const slashEvent = out.slashedNodes[0]!;
    assert.equal(slashEvent.nodeDid, maliciousNode.identity.nodeDid);
    assert.equal(slashEvent.burnedBondMicroUsd, Math.floor(bondBefore * 0.5)); // $4,500 burned!
    assert.equal(slashEvent.reputationAfter, repBefore - 450);
    assert.ok(slashEvent.reputationAfter < 500, "Slashed node reputation must drop strictly below 500");

    const afterRec = router.getNode(maliciousNode.identity.nodeDid)!;
    assert.equal(afterRec.status, "SLASHED");
    assert.equal(afterRec.collateralBondMicroUsd, bondBefore - slashEvent.burnedBondMicroUsd);
    assert.ok(slashReports.some((r) => r.did === maliciousNode.identity.nodeDid), "Slashing must notify TrustChain oracle");

    // Slashed node can NO LONGER send heartbeats or re-enter routing!
    const hbAfterSlash = await maliciousNode.sendHeartbeat(routerUrl);
    assert.equal(hbAfterSlash.status, 403);

    // Verify Dashboard (GET /) & Prometheus /api/metrics report slashing telemetry
    const dash = await fetch(`${routerUrl}/`);
    assert.equal(dash.status, 200);
    const metrics = await (await fetch(`${routerUrl}/api/metrics`)).text();
    assert.match(metrics, /nexus_depin_nodes_active 4/);
    assert.match(metrics, /nexus_depin_nodes_slashed 1/);
    assert.match(metrics, /nexus_depin_slashing_revenue_micro_usd 4500000000/);
  });
});
