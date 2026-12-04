import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createOrLoadNodeIdentity, NexusDepinNode, signPayloadHex } from "../../nexus-node/src/index";
import {
  build402VoucherSigningMessage,
  computeMultilateralNetting,
  computeProgressiveClearingFee,
  NexusDepinRouter,
  SOLIDITY_SELECTORS,
  type AutonomousSupplyChainRun,
  type Cleared402VoucherRecord,
  type MultilateralNettingEpoch,
  type Nexus402Challenge,
  type SignedNexus402Voucher,
} from "../src/index";

describe("Nexus A2A-402 Global Clearinghouse, Multilateral Netting & Autonomous Task-DAG Supply Chain", () => {
  let router: NexusDepinRouter;
  let routerUrl = "";
  const nodes: NexusDepinNode[] = [];

  before(async () => {
    router = new NexusDepinRouter({
      reputationOracle: { getReputation: async () => 860 },
    });
    routerUrl = await router.listen(0, "127.0.0.1");

    const specs = [
      { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
      { region: "ap-south", country: "SG", city: "Singapore", lat: 1.3521, lon: 103.8198 },
      { region: "us-east", country: "US", city: "New York", lat: 40.7128, lon: -74.006 },
    ];
    for (const geo of specs) {
      const n = new NexusDepinNode({ geo, collateralBondMicroUsd: 5_000_000_000, allowLocalhost: true });
      await n.listen(0, "127.0.0.1");
      assert.equal((await n.registerWithRouter(routerUrl)).status, 201);
      nodes.push(n);
    }
  });

  after(async () => {
    for (const n of nodes) await n.close();
    await router.close();
  });

  test("1. Progressive tiered clearing fees & 10% Slashing Insurance reserve conserve every micro-USDC", () => {
    const cases: Array<{ gross: number; expectedTier: string; expectedBps: number }> = [
      { gross: 50_000, expectedTier: "MICRO_402", expectedBps: 50 }, // $0.05 -> 0.50%
      { gross: 50_000_000, expectedTier: "MARKETPLACE_AUCTION", expectedBps: 350 }, // $50 -> 3.50%
      { gross: 2_500_000_000, expectedTier: "MANAGED_ESCROW", expectedBps: 500 }, // $2,500 -> 5.00%
      { gross: 25_000_000_000, expectedTier: "ENTERPRISE_SUPPLY_CHAIN", expectedBps: 300 }, // $25,000 -> 3.00%
    ];

    for (const c of cases) {
      const split = computeProgressiveClearingFee(c.gross);
      assert.equal(split.tier, c.expectedTier);
      assert.equal(split.feeBps, c.expectedBps);
      assert.equal(
        split.netPayeeMicroUsdc + split.treasuryNetFeeMicroUsdc + split.insuranceReserveMicroUsdc,
        c.gross,
        `Exact micro-USDC conservation failed for ${c.gross}`
      );
      assert.equal(
        split.treasuryNetFeeMicroUsdc + split.insuranceReserveMicroUsdc,
        split.totalProtocolFeeMicroUsdc
      );
    }
  });

  test("2. Real HTTP 402 Payment Required handshake, Ed25519 voucher clearing, replay defense (409) & forgery block (403)", async () => {
    const payer = createOrLoadNodeIdentity();
    const payeeDid = nodes[0]!.identity.nodeDid;

    // Step A: Request machine-native HTTP 402 Payment Required invoice
    const chalRes = await fetch(`${routerUrl}/api/clearing/402/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resource: "/api/a2a/zktls-inference",
        memo: "Sub-cent AI tool invocation",
        payeeDid,
        payerHintDid: payer.nodeDid,
        amountMicroUsdc: 250_000, // $0.25 USDC -> MICRO_402 (0.50%)
      }),
    });
    assert.equal(chalRes.status, 402, "Challenge endpoint must return literal HTTP 402 Payment Required");
    const wwwAuth = chalRes.headers.get("www-authenticate") ?? "";
    assert.ok(wwwAuth.startsWith('Nexus402 realm="a2a-clearing"'), `Unexpected WWW-Authenticate: ${wwwAuth}`);
    const challenge = (await chalRes.json()) as Nexus402Challenge;
    assert.equal(challenge.feeBreakdown.tier, "MICRO_402");
    assert.equal(challenge.feeBreakdown.feeBps, 50);

    // Step B: Sign Ed25519 402 voucher locally and submit for clearing
    const unsignedVoucher = {
      protocol: "nexus-a2a-402/v1" as const,
      invoiceId: challenge.invoiceId,
      payerDid: payer.nodeDid,
      payerPublicKeyHex: payer.publicKeyHex,
      payeeDid: challenge.payeeDid,
      amountMicroUsdc: challenge.amountMicroUsdc,
      nonce: challenge.nonce,
      resource: challenge.resource,
      signedAtEpoch: Math.floor(Date.now() / 1000),
    };
    const msg = build402VoucherSigningMessage(unsignedVoucher);
    const signedVoucher: SignedNexus402Voucher = {
      ...unsignedVoucher,
      signatureHex: signPayloadHex(payer.privateKey, msg),
    };

    // Forged voucher (tampered amount) must be rejected with 403
    const forgedRes = await fetch(`${routerUrl}/api/clearing/402/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voucher: { ...signedVoucher, amountMicroUsdc: 999_999 } }),
    });
    assert.equal(forgedRes.status, 403);

    // Valid voucher clears with 200 OK
    const payRes = await fetch(`${routerUrl}/api/clearing/402/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voucher: signedVoucher }),
    });
    assert.equal(payRes.status, 200);
    const cleared = (await payRes.json()) as Cleared402VoucherRecord;
    assert.equal(cleared.grossAmountMicroUsdc, 250_000);
    assert.equal(cleared.feeBreakdown.totalProtocolFeeMicroUsdc, 1_250);

    // Replaying exact same signed voucher must be rejected with 409 Conflict
    const replayRes = await fetch(`${routerUrl}/api/clearing/402/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voucher: signedVoucher }),
    });
    assert.equal(replayRes.status, 409);
  });

  test("3. Multilateral Netting cancels cyclic A->B->C->A agent obligations & compresses liquidity >99%", () => {
    // 3-agent closed loop: A pays B $100, B pays C $100, C pays A $100 (at 0.50% MICRO_402 fee)
    const grossEach = 100_000_000; // $100.00
    const fee = computeProgressiveClearingFee(grossEach, "MICRO_402");
    const epoch = computeMultilateralNetting(
      [
        { voucherId: "v1", voucherHash: "aa".repeat(32), payerDid: "did:a", payeeDid: "did:b", grossAmountMicroUsdc: grossEach, feeBreakdown: fee },
        { voucherId: "v2", voucherHash: "bb".repeat(32), payerDid: "did:b", payeeDid: "did:c", grossAmountMicroUsdc: grossEach, feeBreakdown: fee },
        { voucherId: "v3", voucherHash: "cc".repeat(32), payerDid: "did:c", payeeDid: "did:a", grossAmountMicroUsdc: grossEach, feeBreakdown: fee },
      ],
      () => undefined
    );

    // Gross volume = $300.00, but cycle cancels all $298.50 principal — only $1.50 total protocol fee needs to move!
    assert.equal(epoch.grossVolumeMicroUsdc, 300_000_000);
    assert.equal(epoch.netSettledVolumeMicroUsdc, 1_500_000);
    assert.equal(epoch.cycleCancelledMicroUsdc, 298_500_000);
    assert.equal(epoch.liquidityCompressionPct, 99.5);
    assert.equal(epoch.batchSettlementSelector, SOLIDITY_SELECTORS.BATCH_ACCRUE_REWARDS);
    assert.ok(epoch.batchSettlementCalldata.startsWith("0x85bdd82f"));

    // Verify zero-sum conservation across all net participant positions
    const netSum = epoch.participantNetPositions.reduce((s, p) => s + p.netMicroUsdc, 0);
    assert.equal(netSum, 0, "Multilateral netting graph must be strictly zero-sum");
  });

  test("4. Autonomous 3-Stage Task-DAG Supply Chain runs Vickrey reverse auction across live nodes & settles atomically", async () => {
    // Settle the pending 402 voucher from Test 2 via HTTP API first
    const settleRes = await fetch(`${routerUrl}/api/clearing/netting/settle`, { method: "POST" });
    assert.equal(settleRes.status, 200);
    const settledEpoch = (await settleRes.json()) as MultilateralNettingEpoch;
    assert.equal(settledEpoch.voucherCount, 1);

    // Launch a live 3-stage Autonomous Supply Chain with $25.00 USDC budget
    const dagRes = await fetch(`${routerUrl}/api/clearing/supply-chain/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        objective: "Audit decentralized clearing escrow contracts & synthesize formal verification proof",
        domain: "security-audit",
        totalBudgetMicroUsdc: 25_000_000,
      }),
    });
    assert.equal(dagRes.status, 201);
    const run = (await dagRes.json()) as AutonomousSupplyChainRun;
    assert.equal(run.stages.length, 3);
    assert.ok(run.totalClearedMicroUsdc > 0 && run.totalClearedMicroUsdc <= 25_000_000);
    assert.ok(run.budgetSavedByVickreyMicroUsdc > 0, "Vickrey reverse auction should save budget under cap");

    // Verify all 3 distinct geographic nodes participated (anti-collusion geographic diversity!)
    const uniqueWinnerCities = new Set(run.stages.map((s) => s.winnerCity));
    assert.equal(uniqueWinnerCities.size, 3, `Expected 3 distinct cities, got ${[...uniqueWinnerCities].join(", ")}`);
    for (const st of run.stages) {
      assert.equal(st.status, "SETTLED");
      assert.ok(st.executionCid.startsWith("bafkrei"));
      assert.ok(st.executionSignatureHex.length >= 64);
    }

    // Verify machine-discoverable /.well-known/nexus-402.json and /api/clearing/stats
    const manifestRes = await fetch(`${routerUrl}/.well-known/nexus-402.json`);
    assert.equal(manifestRes.status, 200);
    const manifest = (await manifestRes.json()) as { protocol: string; endpoints: Record<string, string> };
    assert.equal(manifest.protocol, "nexus-a2a-402/v1");
    assert.equal(manifest.endpoints.challenge402, "/api/clearing/402/challenge");

    const statsRes = await fetch(`${routerUrl}/api/clearing/stats`);
    assert.equal(statsRes.status, 200);
    const stats = (await statsRes.json()) as {
      supplyChainRunCount: number;
      nettingEpochCount: number;
      totalInsuranceReserveMicroUsdc: number;
      honestMacroScaleModel: unknown[];
    };
    assert.equal(stats.supplyChainRunCount, 1);
    assert.ok(stats.nettingEpochCount >= 2);
    assert.ok(stats.totalInsuranceReserveMicroUsdc > 0);
    assert.equal(stats.honestMacroScaleModel.length, 5);
  });

  test("5. Live 100-Voucher Real-Ed25519 Clearing Stress Benchmark & Cryptographic Wire Event Tape", async () => {
    const res = await fetch(`${routerUrl}/api/clearing/stress-test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentCount: 12, voucherCount: 100, avgTicketMicroUsdc: 100_000_000 }),
    });
    assert.equal(res.status, 200);
    const bench = (await res.json()) as {
      verifiedSignatureCount: number;
      verifiedTxPerSecond: number;
      zeroSumDeltaMicroUsdc: number;
      txReductionPct: number;
      epoch: MultilateralNettingEpoch;
    };
    assert.equal(bench.verifiedSignatureCount, 100);
    assert.ok(bench.verifiedTxPerSecond > 50, `Expected high real Ed25519 verify throughput, got ${bench.verifiedTxPerSecond}`);
    assert.equal(bench.zeroSumDeltaMicroUsdc, 0, "Stress benchmark must prove exact zero-sum conservation");
    assert.ok(bench.txReductionPct >= 80, `Expected >=80% TX count reduction, got ${bench.txReductionPct}%`);
    assert.ok(bench.epoch.liquidityCompressionPct >= 75, `Expected >=75% liquidity compression, got ${bench.epoch.liquidityCompressionPct}%`);

    const eventsRes = await fetch(`${routerUrl}/api/clearing/events?limit=15`);
    assert.equal(eventsRes.status, 200);
    const evBody = (await eventsRes.json()) as { events: Array<{ type: string }> };
    assert.ok(evBody.events.some((e) => e.type === "STRESS_BENCHMARK_COMPLETED"));
    assert.ok(evBody.events.some((e) => e.type === "DAG_SUPPLY_CHAIN_SETTLED"));
  });
});
