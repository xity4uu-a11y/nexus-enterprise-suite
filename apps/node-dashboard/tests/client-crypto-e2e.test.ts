import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { NexusDepinNode } from "../../../services/nexus-node/src/index";
import { NexusDepinRouter } from "../../../services/nexus-router/src/index";
import {
  authenticateWithSeed,
  claimNodeRewards,
  fetchNodeStats,
  NexusApiError,
} from "../src/lib/api";
import { deriveIdentityFromSeedHex, generateRandomSeedHex } from "../src/lib/ed25519";

describe("DePIN Phase 2 (Step 3): Dashboard tweetnacl Ed25519 Login, Stats & Claim E2E", () => {
  let targetServer: http.Server;
  let targetUrl = "";
  let router: NexusDepinRouter;
  let routerUrl = "";
  let node: NexusDepinNode;
  const operatorSeedHex = generateRandomSeedHex();

  before(async () => {
    targetServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>DePIN Live Page</title></head><body><h1>Verified</h1></body></html>");
    });
    await new Promise<void>((r) => targetServer.listen(0, "127.0.0.1", r));
    targetUrl = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}/verify`;

    router = new NexusDepinRouter({
      requestFeeMicroUsd: 2_000, // 1,990 operator + 10 treasury
      uptimeRewardMicroUsdc: 200, // 199 operator + 1 treasury
      reputationOracle: { getReputation: async () => 915 },
    });
    routerUrl = await router.listen(0, "127.0.0.1");

    node = new NexusDepinNode({
      seedHex: operatorSeedHex,
      geo: { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
      collateralBondMicroUsd: 5_000_000_000,
      allowLocalhost: true,
    });
    await node.listen(0, "127.0.0.1");
    const reg = await node.registerWithRouter(routerUrl);
    assert.equal(reg.status, 201);
  });

  after(async () => {
    await node.close();
    await router.close();
    await new Promise<void>((r) => targetServer.close(() => r()));
  });

  test("1. Browser tweetnacl derives exact same did:trustchain DID as nexus-node & completes nonce challenge login", async () => {
    const clientIdentity = deriveIdentityFromSeedHex(operatorSeedHex);
    assert.equal(clientIdentity.nodeDid, node.identity.nodeDid, "Browser tweetnacl DID must match nexus-node DID");
    assert.equal(clientIdentity.publicKeyHex, node.identity.publicKeyHex);

    // Execute 1 real browsing request so operator earns 1,990 micro-USDC
    const routeRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: targetUrl,
        clientGeo: { region: "eu-central", lat: 50.11, lon: 8.68 },
        allowLocalhost: true,
      }),
    });
    assert.equal(routeRes.status, 200);

    // Authenticate using apps/node-dashboard/src/lib/api.ts + tweetnacl local Ed25519 signature!
    const { session, stats } = await authenticateWithSeed({ routerUrl, seedHex: operatorSeedHex });
    assert.equal(session.mode, "live");
    assert.equal(session.nodeDid, node.identity.nodeDid);
    assert.ok(session.token.includes("."));
    assert.equal(stats.reputationScore, 915);
    assert.equal(stats.accruedRewardsMicroUsdc, 1_990);
    assert.equal(stats.claimedRewardsMicroUsdc, 0);

    // Fetch stats with Bearer session token
    const fresh = await fetchNodeStats({ routerUrl, nodeDid: session.nodeDid, token: session.token });
    assert.equal(fresh.accruedRewardsMicroUsdc, 1_990);

    // Claim USDC Rewards via POST /api/node/:did/claim
    const receipt = await claimNodeRewards({
      routerUrl,
      nodeDid: session.nodeDid,
      token: session.token,
      idempotencyKey: "e2e-dashboard-claim-1",
    });
    assert.equal(receipt.netOperatorMicroUsdc, 1_990);
    assert.ok(receipt.erc20TransferCalldata.startsWith("0xa9059cbb"));

    // Confirm updated balances immediately
    const afterClaim = await fetchNodeStats({ routerUrl, nodeDid: session.nodeDid, token: session.token });
    assert.equal(afterClaim.accruedRewardsMicroUsdc, 0);
    assert.equal(afterClaim.claimedRewardsMicroUsdc, 1_990);

    // Double-claim returns user-friendly NexusApiError (409 NO_REWARDS_TO_CLAIM)
    await assert.rejects(
      () => claimNodeRewards({ routerUrl, nodeDid: session.nodeDid, token: session.token }),
      (err: unknown) =>
        err instanceof NexusApiError &&
        err.code === "NO_REWARDS_TO_CLAIM" &&
        err.message.toLowerCase().includes("already claimed")
    );

    // Slashed node claim returns user-friendly NexusApiError (403 NODE_SLASHED)
    await router.slashNode(node.identity.nodeDid, "Simulated Byzantine test", "req_test_slash");
    await assert.rejects(
      () => claimNodeRewards({ routerUrl, nodeDid: session.nodeDid, token: session.token }),
      (err: unknown) =>
        err instanceof NexusApiError &&
        err.code === "NODE_SLASHED" &&
        err.message.toLowerCase().includes("slashed")
    );
  });
});
