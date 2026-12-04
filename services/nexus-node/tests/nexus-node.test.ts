import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import {
  NexusDepinNode,
  verifyHeartbeatSignature,
  verifyReceiptSignature,
  verifyRegistrationSignature,
  verifyZkTlsAttestation,
} from "../src/index";

describe("DePIN Phase 1: nexus-node Worker Unit Suite", () => {
  let originServer: http.Server;
  let originUrl = "";

  before(async () => {
    originServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><head><title>Oracle Price Feed</title></head><body><h1>ETH/USD: $3,850.00</h1></body></html>");
    });
    await new Promise<void>((r) => originServer.listen(0, "127.0.0.1", r));
    originUrl = `http://127.0.0.1:${(originServer.address() as AddressInfo).port}/price`;
  });

  after(async () => {
    await new Promise<void>((r) => originServer.close(() => r()));
  });

  test("1. Self-certifying Ed25519 DID, signed registration/heartbeat & verified zkTLS + execution receipt", async () => {
    const node = new NexusDepinNode({
      geo: { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
      collateralBondMicroUsd: 10_000_000_000,
      allowLocalhost: true,
    });
    const endpoint = await node.listen(0, "127.0.0.1");

    try {
      const reg = node.buildRegistrationPayload();
      assert.equal(verifyRegistrationSignature(reg).valid, true);
      assert.ok(reg.nodeDid.startsWith("did:trustchain:mainnet:z"));

      const hb = node.buildHeartbeatPayload();
      assert.equal(verifyHeartbeatSignature(hb, reg.publicKeyHex).valid, true);

      const res = await fetch(`${endpoint}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: "req_unit_1", url: originUrl, requireZkTls: true }),
      });
      assert.equal(res.status, 200);
      const out = (await res.json()) as Awaited<ReturnType<NexusDepinNode["executeBrowse"]>>;

      assert.equal(out.page.title, "Oracle Price Feed");
      assert.equal(verifyReceiptSignature(out.receipt).valid, true);
      assert.equal(
        verifyZkTlsAttestation(out.zkTlsProof, {
          targetOrigin: new URL(originUrl).origin,
          domSha256: out.page.domSha256,
          nodeDid: node.identity.nodeDid,
          nodePublicKeyHex: node.identity.publicKeyHex,
        }).valid,
        true
      );

      // Tampering with zkTLS DOM hash MUST fail verification!
      assert.equal(
        verifyZkTlsAttestation(
          { ...out.zkTlsProof, domSha256: "f".repeat(64) },
          {
            targetOrigin: new URL(originUrl).origin,
            domSha256: out.page.domSha256,
            nodeDid: node.identity.nodeDid,
            nodePublicKeyHex: node.identity.publicKeyHex,
          }
        ).valid,
        false
      );
    } finally {
      await node.close();
    }
  });
});
