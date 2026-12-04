import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { NexusDepinNode, signPayloadHex } from "../../nexus-node/src/index";
import {
  A2AClearUsdcTreasuryAdapter,
  deriveEd25519PayoutWallet,
  encodeErc20TransferCalldata,
  encodeSettleDirectUsdcCalldata,
  EVM_ADDRESS_REGEX,
  NexusDepinRouter,
  SOLIDITY_EVENT_TOPICS,
  SOLIDITY_SELECTORS,
  type NodeOperatorStats,
  type OperatorAuthChallenge,
  type OperatorAuthVerifyResponse,
  type RouteBrowseResponse,
  type UsdcPayoutReceipt,
} from "../src/index";

describe("DePIN Phase 2 (Step 2): USDC Micro-Payout Economics & A2A Clear Treasury Integration", () => {
  let targetServer: http.Server;
  let targetUrl = "";
  let router: NexusDepinRouter;
  let routerUrl = "";
  const nodes: NexusDepinNode[] = [];

  before(async () => {
    targetServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>USDC Oracle Feed</title></head><body><h1>ETH/USDC: 3420.50</h1></body></html>");
    });
    await new Promise<void>((r) => targetServer.listen(0, "127.0.0.1", r));
    targetUrl = `http://127.0.0.1:${(targetServer.address() as AddressInfo).port}/feed`;

    const treasury = new A2AClearUsdcTreasuryAdapter({
      chain: "base-mainnet",
      treasuryFeeBps: 50, // 0.50% matching A2AClearEscrow.sol
    });

    router = new NexusDepinRouter({
      requestFeeMicroUsd: 2_000, // $0.002000 gross per execute -> 10 treasury / 1,990 operator
      uptimeRewardMicroUsdc: 200, // $0.000200 gross per signed heartbeat -> 1 treasury / 199 operator
      protocolFeeBps: 50,
      usdcTreasury: treasury,
      reputationOracle: {
        getReputation: async () => 880,
      },
    });
    routerUrl = await router.listen(0, "127.0.0.1");

    const specs = [
      { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
      { region: "ap-south", country: "SG", city: "Singapore", lat: 1.3521, lon: 103.8198 },
      { region: "us-east", country: "US", city: "New York", lat: 40.7128, lon: -74.006 },
    ];

    for (const s of specs) {
      const n = new NexusDepinNode({
        geo: s,
        collateralBondMicroUsd: 5_000_000_000, // $5,000 bond
        allowLocalhost: true,
      });
      await n.listen(0, "127.0.0.1");
      const reg = await n.registerWithRouter(routerUrl);
      assert.equal(reg.status, 201);
      nodes.push(n);
    }
  });

  after(async () => {
    for (const n of nodes) await n.close();
    await router.close();
    await new Promise<void>((r) => targetServer.close(() => r()));
  });

  test("1. Ed25519-derived EVM wallet determinism & ERC-20 USDC transfer calldata encoding", () => {
    const frankfurt = nodes[0]!;
    const derived1 = deriveEd25519PayoutWallet(frankfurt.identity.publicKeyHex);
    const derived2 = deriveEd25519PayoutWallet(frankfurt.identity.publicKeyHex);
    assert.equal(derived1, derived2);
    assert.match(derived1, EVM_ADDRESS_REGEX);
    assert.equal(frankfurt.collateralBondAddress, derived1, "nexus-node default bond address matches Ed25519-derived wallet");

    const calldata = encodeErc20TransferCalldata(derived1, 1_990);
    assert.ok(calldata.startsWith("0xa9059cbb"), "Must begin with ERC-20 transfer(address,uint256) selector");
    assert.equal(calldata.length, 2 + 8 + 64 + 64, "Standard 68-byte ABI calldata");
    assert.ok(calldata.endsWith((1_990).toString(16).padStart(64, "0")));
  });

  test("2. Execution + Uptime heartbeat rewards accrue with exact 0.50% A2A Clear Treasury split", async () => {
    const frankfurt = nodes[0]!;

    // Trigger 1 signed uptime heartbeat -> gross 200 micro-USDC -> 1 treasury / 199 operator
    const hbRes = await frankfurt.sendHeartbeat(routerUrl);
    assert.equal(hbRes.status, 200);
    assert.equal(router.getNode(frankfurt.identity.nodeDid)!.accruedRewardsMicroUsdc, 199);

    // Trigger 1 successful single-node execution routed to Frankfurt -> gross 2,000 -> 10 treasury / 1,990 operator
    const execRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?t=1`,
        clientGeo: { region: "eu-central", lat: 50.11, lon: 8.68 },
        allowLocalhost: true,
      }),
    });
    assert.equal(execRes.status, 200);
    const execOut = (await execRes.json()) as RouteBrowseResponse;
    assert.equal(execOut.winningNodeDid, frankfurt.identity.nodeDid);
    assert.equal(execOut.rewards.length, 1);
    assert.equal(execOut.protocolFeeMicroUsd, 10, "0.50% of 2,000 micro-USDC = 10 micro-USDC");
    assert.equal(execOut.operatorPayoutMicroUsd, 1_990, "99.50% of 2,000 micro-USDC = 1,990 micro-USDC");

    // Verify GET /api/node/:did/stats reports combined uptime (199) + execution (1,990) = 2,189 micro-USDC
    const statsRes = await fetch(`${routerUrl}/api/node/${encodeURIComponent(frankfurt.identity.nodeDid)}/stats`);
    assert.equal(statsRes.status, 200);
    const stats = (await statsRes.json()) as NodeOperatorStats;
    assert.equal(stats.uptimeRewardsMicroUsdc, 199);
    assert.equal(stats.executionRewardsMicroUsdc, 1_990);
    assert.equal(stats.accruedRewardsMicroUsdc, 2_189);
    assert.equal(stats.treasuryFeesGeneratedMicroUsdc, 11);
    assert.equal(stats.usdcChain, "base-mainnet");
    assert.equal(stats.usdcTokenAddress, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    assert.equal(stats.ed25519DerivedWallet, deriveEd25519PayoutWallet(frankfurt.identity.publicKeyHex));
    assert.ok(stats.uptimePercent > 0 && stats.uptimePercent <= 100);
  });

  test("3. POST /api/node/:did/claim settles via A2A Clear USDC Treasury with idempotency & double-claim protection", async () => {
    const frankfurt = nodes[0]!;
    const idempotencyKey = "claim-test-frankfurt-001";

    const claimRes = await fetch(`${routerUrl}/api/node/${encodeURIComponent(frankfurt.identity.nodeDid)}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idempotencyKey, useDerivedWallet: true }),
    });
    assert.equal(claimRes.status, 200);
    const receipt = (await claimRes.json()) as UsdcPayoutReceipt;
    assert.equal(receipt.status, "SETTLED_MOCK");
    assert.equal(receipt.chainId, 8453);
    assert.equal(receipt.netOperatorMicroUsdc, 2_189);
    assert.equal(receipt.recipientWallet, deriveEd25519PayoutWallet(frankfurt.identity.publicKeyHex));
    assert.ok(receipt.erc20TransferCalldata.startsWith("0xa9059cbb"));
    assert.match(receipt.txHash, /^0x[0-9a-f]{64}$/);

    // Retrying with the SAME idempotencyKey returns the exact same receipt (safe network retry!)
    const retryRes = await fetch(`${routerUrl}/api/node/${encodeURIComponent(frankfurt.identity.nodeDid)}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idempotencyKey }),
    });
    assert.equal(retryRes.status, 200);
    const retryReceipt = (await retryRes.json()) as UsdcPayoutReceipt;
    assert.equal(retryReceipt.payoutId, receipt.payoutId);

    // Attempting a brand-new claim with 0 accrued balance returns 409 NO_REWARDS_TO_CLAIM
    const emptyClaim = await fetch(`${routerUrl}/api/node/${encodeURIComponent(frankfurt.identity.nodeDid)}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(emptyClaim.status, 409);
    assert.equal(((await emptyClaim.json()) as { code: string }).code, "NO_REWARDS_TO_CLAIM");

    // Verify stats reflect accrued=0, claimed=2189
    const afterStats = (await (
      await fetch(`${routerUrl}/api/node/${encodeURIComponent(frankfurt.identity.nodeDid)}/stats`)
    ).json()) as NodeOperatorStats;
    assert.equal(afterStats.accruedRewardsMicroUsdc, 0);
    assert.equal(afterStats.claimedRewardsMicroUsdc, 2_189);
  });

  test("4. Economic Loop Integrity: 3-Node Consensus rewards 2 honest nodes & blocks malicious slashed node from rewards/claims", async () => {
    const malicious = nodes[2]!; // New York
    malicious.simulateMaliciousTamper = true;

    const sensitiveRes = await fetch(`${routerUrl}/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `${targetUrl}?sensitive=usdc`,
        clientGeo: { region: "eu-central", lat: 50.11, lon: 8.68 },
        sensitive: true,
        bypassCache: true,
        allowLocalhost: true,
      }),
    });
    assert.equal(sensitiveRes.status, 200);
    const out = (await sensitiveRes.json()) as RouteBrowseResponse;

    // 2 honest nodes (Frankfurt + Singapore) each earned 1,990 micro-USDC = 3,980 total; 20 treasury fee
    assert.equal(out.quorumAgreed, 2);
    assert.equal(out.rewards.length, 2);
    assert.equal(out.operatorPayoutMicroUsd, 3_980);
    assert.equal(out.protocolFeeMicroUsd, 20);
    assert.ok(!out.rewards.some((r) => r.nodeDid === malicious.identity.nodeDid), "Malicious node must receive ZERO rewards");

    // Malicious node was slashed & blocked from BOTH direct rewardNode() and HTTP /claim!
    assert.equal(out.slashedNodes.length, 1);
    await assert.rejects(
      () => router.rewardNode(malicious.identity.nodeDid, 1_000),
      (err: { code?: string }) => err.code === "NODE_SLASHED"
    );

    const slashedClaim = await fetch(`${routerUrl}/api/node/${encodeURIComponent(malicious.identity.nodeDid)}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(slashedClaim.status, 403);
    assert.equal(((await slashedClaim.json()) as { code: string }).code, "NODE_SLASHED");

    // Verify Prometheus metrics expose accrued + claimed USDC counters
    const metrics = await (await fetch(`${routerUrl}/api/metrics`)).text();
    assert.match(metrics, /nexus_depin_operator_rewards_accrued_micro_usdc 3980/);
    assert.match(metrics, /nexus_depin_operator_rewards_claimed_micro_usdc 2189/);
  });

  test("5. Passwordless Ed25519 DID Login Challenge-Response Auth, Anti-Replay & Scoped Bearer Sessions", async () => {
    const singapore = nodes[1]!;

    // 1. Request single-use challenge nonce
    const chRes = await fetch(`${routerUrl}/api/auth/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodeDid: singapore.identity.nodeDid }),
    });
    assert.equal(chRes.status, 200);
    const challenge = (await chRes.json()) as OperatorAuthChallenge;
    assert.equal(challenge.nodeDid, singapore.identity.nodeDid);
    assert.match(challenge.nonce, /^[0-9a-f]{64}$/);

    // 2. Sign challenge message locally with node's Ed25519 private key (private key NEVER sent!)
    const signatureHex = signPayloadHex(singapore.identity.privateKey, challenge.message);

    const verifyRes = await fetch(`${routerUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeId: challenge.challengeId,
        nodeDid: singapore.identity.nodeDid,
        publicKeyHex: singapore.identity.publicKeyHex,
        signatureHex,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const auth = (await verifyRes.json()) as OperatorAuthVerifyResponse;
    assert.equal(auth.authenticated, true);
    assert.ok(auth.token.includes("."));
    assert.equal(auth.stats.nodeDid, singapore.identity.nodeDid);

    // 3. Replaying the exact same challenge MUST fail with 401 AUTH_CHALLENGE_EXPIRED
    const replayRes = await fetch(`${routerUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeId: challenge.challengeId,
        nodeDid: singapore.identity.nodeDid,
        publicKeyHex: singapore.identity.publicKeyHex,
        signatureHex,
      }),
    });
    assert.equal(replayRes.status, 401);

    // 4. Scoped Bearer token works on Singapore stats, rejected (403) on Frankfurt stats!
    const okStats = await fetch(`${routerUrl}/api/node/${encodeURIComponent(singapore.identity.nodeDid)}/stats`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    assert.equal(okStats.status, 200);

    const crossStats = await fetch(`${routerUrl}/api/node/${encodeURIComponent(nodes[0]!.identity.nodeDid)}/stats`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    assert.equal(crossStats.status, 403);
  });

  test("6. Phase 3 Router Mock Parity: exact Solidity 0.8.24 calldata selectors & simulated EVM event logs", async () => {
    const singapore = nodes[1]!;
    const wallet = deriveEd25519PayoutWallet(singapore.identity.publicKeyHex);

    // Verify exact A2AClearEscrow.settleDirectUsdc selector & 132-byte ABI layout
    const settlementKeyHex = `0x${"ab".repeat(32)}`;
    const directCalldata = encodeSettleDirectUsdcCalldata({
      settlementKeyHex,
      buyerAddress: "0xA2AC1ea000000000000000000000000000008453",
      nodeOperatorAddress: wallet,
      grossAmountMicroUsdc: 2_000,
    });
    assert.ok(directCalldata.startsWith(SOLIDITY_SELECTORS.SETTLE_DIRECT_USDC), "Must match 0x9c758d40");
    assert.equal(directCalldata.length, 2 + 8 + 64 * 4, "4 bytes selector + 4x32-byte static ABI words");

    // Claim Singapore's accrued consensus reward and inspect emitted Solidity logs
    const claimRes = await fetch(`${routerUrl}/api/node/${encodeURIComponent(singapore.identity.nodeDid)}/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "phase3-event-mirror-claim" }),
    });
    assert.equal(claimRes.status, 200);
    const receipt = (await claimRes.json()) as UsdcPayoutReceipt;
    assert.equal(receipt.escrowCalldata, SOLIDITY_SELECTORS.CLAIM_REWARDS);
    assert.equal(receipt.emittedEvents.length, 2);
    assert.equal(receipt.emittedEvents[0]?.eventName, "OperatorPayoutClaimed");
    assert.equal(receipt.emittedEvents[0]?.topic0, SOLIDITY_EVENT_TOPICS.OPERATOR_PAYOUT_CLAIMED);
    assert.equal(receipt.emittedEvents[1]?.eventName, "Transfer");
    assert.equal(receipt.emittedEvents[1]?.topic0, SOLIDITY_EVENT_TOPICS.ERC20_TRANSFER);
    assert.ok(receipt.simulatedBlockNumber > 24_800_000);
  });
});
