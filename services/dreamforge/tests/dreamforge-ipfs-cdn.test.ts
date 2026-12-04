import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, test } from "node:test";
import {
  computeIpfsCidV1,
  createDreamForgeServer,
  DreamForgeEngine,
  DreamForgeError,
  LocalContentAddressedIpfsStore,
  RemoteIpfsPinningAdapter,
  SqliteDreamForgeStore,
} from "../src/index";

describe("Phase 3: DreamForge Decentralized Storage (IPFS CIDv1 + Time-Bound Signed CDN Gateway)", () => {
  test("1. Computes spec-compliant RFC-4648 base32 IPFS CIDv1 (bafkrei...) deterministically", () => {
    // Known IPFS CIDv1 raw-leaves test vector for empty payload "" -> bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku
    const empty = computeIpfsCidV1("");
    assert.equal(
      empty.cidV1,
      "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
      "CIDv1 must match official IPFS raw-leaves test vector bit-for-bit"
    );

    const a = computeIpfsCidV1('{"episode":1}\n');
    const b = computeIpfsCidV1('{"episode":1}\n');
    assert.equal(a.cidV1, b.cidV1);
    assert.ok(a.cidV1.startsWith("bafkrei"));
  });

  test("2. License-gated IPFS pinning & time-bound Ed25519 Signed CDN URL (valid, expired 410, tampered 403, quota 429)", async () => {
    const engine = new DreamForgeEngine({
      store: new SqliteDreamForgeStore(":memory:"),
      ipfsAdapter: new LocalContentAddressedIpfsStore(null),
      trustChainBridge: null,
      a2aClearBridge: null,
    });
    await engine.initialize();

    const ds = await engine.runSimulationJob({
      name: "IPFS-Pinned-Robotics-v1",
      creatorDid: "did:trustchain:mainnet:Creator01",
      scenarioType: "ROBOTICS_ARM_MANIPULATION",
      seed: "ipfs-seed-2026",
      episodeCount: 4,
      stepsPerEpisode: 20,
    });

    // Unlicensed buyer cannot obtain a signed CDN URL (403 LICENSE_REQUIRED)
    await assert.rejects(
      () => engine.createSignedDownloadUrl(ds.datasetId, { buyerDid: "did:trustchain:mainnet:Pirate99" }),
      (err: unknown) => err instanceof DreamForgeError && err.statusCode === 403 && err.code === "LICENSE_REQUIRED"
    );

    // Issue commercial license -> Buyer obtains signed time-bound CDN URL
    const lic = await engine.issueLicense(ds.datasetId, {
      buyerOrg: "Tesla Optimus Training Division",
      buyerDid: "did:trustchain:mainnet:OemBuyer01",
      tier: "SOVEREIGN_ROBOTICS_OEM",
    });

    const baseEpoch = 1_800_000_000;
    const { pin, grant } = await engine.createSignedDownloadUrl(ds.datasetId, {
      buyerDid: "did:trustchain:mainnet:OemBuyer01",
      ttlSeconds: 120,
      maxDownloads: 2,
      nowEpoch: baseEpoch,
    });
    assert.ok(pin.cidV1.startsWith("bafkrei"));
    assert.equal(grant.licenseId, lic.licenseId);

    // Download #1 & #2 succeed with verified JSONL content
    const dl1 = await engine.downloadViaSignedCdn(pin.cidV1, grant.token, baseEpoch + 10);
    assert.equal(dl1.downloadsUsed, 1);
    assert.equal(dl1.downloadsRemaining, 1);
    assert.equal(dl1.content.toString("utf8").trim().split("\n").length, 4);

    const dl2 = await engine.downloadViaSignedCdn(pin.cidV1, grant.token, baseEpoch + 20);
    assert.equal(dl2.downloadsRemaining, 0);

    // Download #3 exceeds maxDownloads -> 429 DOWNLOAD_LIMIT_EXCEEDED
    await assert.rejects(
      () => engine.downloadViaSignedCdn(pin.cidV1, grant.token, baseEpoch + 30),
      (err: unknown) => err instanceof DreamForgeError && err.statusCode === 429 && err.code === "DOWNLOAD_LIMIT_EXCEEDED"
    );

    // Fresh token fails after TTL expiry -> 410 DOWNLOAD_URL_EXPIRED
    const { grant: expGrant } = await engine.createSignedDownloadUrl(ds.datasetId, {
      buyerDid: "did:trustchain:mainnet:OemBuyer01",
      ttlSeconds: 60,
      nowEpoch: baseEpoch,
    });
    await assert.rejects(
      () => engine.downloadViaSignedCdn(pin.cidV1, expGrant.token, baseEpoch + 61),
      (err: unknown) => err instanceof DreamForgeError && err.statusCode === 410 && err.code === "DOWNLOAD_URL_EXPIRED"
    );

    // Tampered Ed25519 signature -> 403 INVALID_DOWNLOAD_SIGNATURE
    const badToken = expGrant.token.slice(0, -4) + "dead";
    await assert.rejects(
      () => engine.downloadViaSignedCdn(pin.cidV1, badToken, baseEpoch + 5),
      (err: unknown) =>
        err instanceof DreamForgeError && err.statusCode === 403 && err.code === "INVALID_DOWNLOAD_SIGNATURE"
    );

    await engine.close();
  });

  test("3. Remote Pinata/Kubo HTTP Pinning Adapter & live HTTP Signed CDN Gateway endpoint", async () => {
    let pinnedFileReceived = false;
    const mockIpfsServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        pinnedFileReceived = chunks.length > 0 && req.headers.authorization === "Bearer pinata-test-jwt";
        res.writeHead(200, { "Content-Type": "application/json" });
        // Return valid computed CID via local cache fallback or mock response
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((r) => mockIpfsServer.listen(0, "127.0.0.1", r));
    const mockIpfsUrl = `http://127.0.0.1:${(mockIpfsServer.address() as AddressInfo).port}`;

    const engine = new DreamForgeEngine({
      store: new SqliteDreamForgeStore(":memory:"),
      ipfsAdapter: new RemoteIpfsPinningAdapter({
        provider: "pinata-http",
        endpointUrl: mockIpfsUrl,
        bearerToken: "pinata-test-jwt",
        cacheDir: null,
      }),
      trustChainBridge: null,
      a2aClearBridge: null,
    });
    await engine.initialize();

    const server = createDreamForgeServer(engine, { apiToken: "df-cdn-api-token" });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const simRes = await fetch(`${base}/api/v1/simulations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer df-cdn-api-token" },
        body: JSON.stringify({
          name: "HTTP-CDN-RLVR-Corpus",
          creatorDid: "did:trustchain:mainnet:Creator02",
          scenarioType: "SYNTHETIC_REASONING_TRACE",
          episodeCount: 5,
        }),
      });
      assert.equal(simRes.status, 201);
      const ds = (await simRes.json()) as { datasetId: string };

      const licRes = await fetch(`${base}/api/v1/datasets/${ds.datasetId}/license`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer df-cdn-api-token" },
        body: JSON.stringify({
          buyerOrg: "Frontier AI Lab",
          buyerDid: "did:trustchain:mainnet:LabBuyer01",
          tier: "ENTERPRISE_AI_LAB",
        }),
      });
      assert.equal(licRes.status, 201);

      const grantRes = await fetch(`${base}/api/v1/datasets/${ds.datasetId}/signed-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer df-cdn-api-token" },
        body: JSON.stringify({
          buyerDid: "did:trustchain:mainnet:LabBuyer01",
          ttlSeconds: 180,
          maxDownloads: 3,
        }),
      });
      assert.equal(grantRes.status, 200);
      assert.equal(pinnedFileReceived, true, "Remote Pinata HTTP endpoint must receive pinned multipart dataset");
      const { pin, grant } = (await grantRes.json()) as {
        pin: { cidV1: string; provider: string };
        grant: { signedUrl: string };
      };
      assert.equal(pin.provider, "pinata-http");

      // Download via public signed CDN URL (NO API token needed — signed Ed25519 grant authenticates!)
      const cdnRes = await fetch(grant.signedUrl);
      assert.equal(cdnRes.status, 200);
      assert.equal(cdnRes.headers.get("x-ipfs-cid"), pin.cidV1);
      const jsonl = await cdnRes.text();
      assert.equal(jsonl.trim().split("\n").length, 5);

      // Direct CDN access without token fails 403
      const noTok = await fetch(`${base}/cdn/datasets/${pin.cidV1}`);
      assert.equal(noTok.status, 403);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await new Promise<void>((r) => mockIpfsServer.close(() => r()));
      await engine.close();
    }
  });
});
