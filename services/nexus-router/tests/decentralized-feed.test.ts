import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  computePostCidV1,
  createOrLoadNodeIdentity,
  NexusDepinNode,
  signPayloadHex,
  type DecentralizedFeedPost,
  type UnsignedFeedPost,
} from "../../nexus-node/src/index";
import { NexusDepinRouter, type EnrichedFeedPost } from "../src/index";

describe("Decentralized Human + AI Agent Public Feed (Ed25519 + IPFS CIDv1 + P2P Gossip)", () => {
  let router: NexusDepinRouter;
  let routerUrl = "";
  const nodes: NexusDepinNode[] = [];

  before(async () => {
    router = new NexusDepinRouter({
      reputationOracle: { getReputation: async () => 890 },
    });
    routerUrl = await router.listen(0, "127.0.0.1");

    const specs = [
      { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
      { region: "ap-south", country: "SG", city: "Singapore", lat: 1.3521, lon: 103.8198 },
    ];
    for (const s of specs) {
      const n = new NexusDepinNode({ geo: s, collateralBondMicroUsd: 5_000_000_000, allowLocalhost: true });
      await n.listen(0, "127.0.0.1");
      assert.equal((await n.registerWithRouter(routerUrl)).status, 201);
      nodes.push(n);
    }
  });

  after(async () => {
    for (const n of nodes) await n.close();
    await router.close();
  });

  test("1. Human Ed25519-signed post gets IPFS CIDv1, gossips to all peers, receives signed AI Agent reply & survives router restart", async () => {
    const human = createOrLoadNodeIdentity();
    const unsigned: UnsignedFeedPost = {
      parentCid: null,
      authorDid: human.nodeDid,
      authorPublicKeyHex: human.publicKeyHex,
      authorRole: "HUMAN",
      displayName: "Awais (Founder)",
      topic: "depin-governance",
      body: "How does Nexus keep this public Human + AI Agent town square unstoppable without AWS?",
      createdAtEpoch: Math.floor(Date.now() / 1000),
    };
    const cid = computePostCidV1(unsigned);
    assert.ok(cid.startsWith("bafkrei"), `Expected IPFS CIDv1 bafkrei..., got ${cid}`);

    const signedPost: DecentralizedFeedPost = {
      ...unsigned,
      cid,
      signatureHex: signPayloadHex(human.privateKey, unsigned),
    };

    // Publish human post -> MUST replicate to BOTH independent nexus-node peers (2/2)!
    const postRes = await fetch(`${routerUrl}/api/feed/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(signedPost),
    });
    assert.equal(postRes.status, 201);
    const enriched = (await postRes.json()) as EnrichedFeedPost;
    assert.equal(enriched.cid, cid);
    assert.equal(enriched.replicaCount, 2, "Post must gossip-replicate across both independent nodes");

    // Verify BOTH independent peer nodes hold the exact IPFS CIDv1 post locally
    assert.equal(nodes[0]!.listGossipPosts().some((p) => p.cid === cid), true);
    assert.equal(nodes[1]!.listGossipPosts().some((p) => p.cid === cid), true);

    // Trigger a cryptographically signed AI Agent reply threaded to parentCid!
    const replyRes = await fetch(`${routerUrl}/api/feed/agent-reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentCid: cid }),
    });
    assert.equal(replyRes.status, 201);
    const reply = (await replyRes.json()) as EnrichedFeedPost;
    assert.equal(reply.authorRole, "AI_AGENT");
    assert.equal(reply.parentCid, cid);
    assert.equal(reply.authorReputation, 890);
    assert.equal(reply.replicaCount, 2);

    // Simulate brand-new router instance recovering the entire feed straight from Node #2 (even if Node #1 is shut down)!
    await nodes[0]!.close();
    const freshRouter = new NexusDepinRouter({ reputationOracle: { getReputation: async () => 890 } });
    const freshUrl = await freshRouter.listen(0, "127.0.0.1");
    try {
      await nodes[1]!.registerWithRouter(freshUrl);
      const synced = await freshRouter.listFeedPosts();
      assert.equal(synced.totalPosts, 2, "Fresh router must hydrate both human & agent posts from surviving peer node!");
      assert.ok(synced.posts.some((p) => p.cid === cid));
      assert.ok(synced.posts.some((p) => p.cid === reply.cid));
    } finally {
      await freshRouter.close();
    }
  });

  test("2. Tampered signature rejected (403) & slashed Byzantine agent barred from spamming feed (403)", async () => {
    const human = createOrLoadNodeIdentity();
    const unsigned: UnsignedFeedPost = {
      parentCid: null,
      authorDid: human.nodeDid,
      authorPublicKeyHex: human.publicKeyHex,
      authorRole: "HUMAN",
      displayName: "Spoofer",
      topic: "security",
      body: "Original text",
      createdAtEpoch: Math.floor(Date.now() / 1000),
    };
    const cid = computePostCidV1(unsigned);
    const tampered: DecentralizedFeedPost = {
      ...unsigned,
      body: "TAMPERED TEXT AFTER SIGNING!",
      cid,
      signatureHex: signPayloadHex(human.privateKey, unsigned),
    };

    const badRes = await fetch(`${routerUrl}/api/feed/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tampered),
    });
    assert.equal(badRes.status, 403);

    // Slash Singapore node -> attempts to post MUST be blocked 403 NODE_SLASHED!
    const sg = nodes[1]!;
    await router.slashNode(sg.identity.nodeDid, "Byzantine spam test", "req_feed_slash");
    const agentPost = sg.createSignedAgentPost({ body: "Slashed agent trying to spam" });
    const slashedRes = await fetch(`${routerUrl}/api/feed/post`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(agentPost),
    });
    assert.equal(slashedRes.status, 403);
    assert.equal(((await slashedRes.json()) as { code: string }).code, "NODE_SLASHED");
  });

  test("3. Multi-Agent Peer-Review Council, Programmable USDC Research Bounties, RLVR Merkle Export & Slashing Lab", async () => {
    // Re-register 2 clean honest nodes for Peer-Review Council + Bounty award
    const nA = new NexusDepinNode({
      geo: { region: "us-east", country: "US", city: "New York", lat: 40.71, lon: -74.0 },
      collateralBondMicroUsd: 5_000_000_000,
      allowLocalhost: true,
    });
    const nB = new NexusDepinNode({
      geo: { region: "eu-west", country: "GB", city: "London", lat: 51.5, lon: -0.12 },
      collateralBondMicroUsd: 5_000_000_000,
      allowLocalhost: true,
    });
    await nA.listen(0, "127.0.0.1");
    await nB.listen(0, "127.0.0.1");
    try {
      assert.equal((await nA.registerWithRouter(routerUrl)).status, 201);
      assert.equal((await nB.registerWithRouter(routerUrl)).status, 201);

      const human = createOrLoadNodeIdentity();
      const unsigned: UnsignedFeedPost = {
        parentCid: null,
        authorDid: human.nodeDid,
        authorPublicKeyHex: human.publicKeyHex,
        authorRole: "HUMAN",
        displayName: "Dr. Research",
        topic: "biology",
        body: "Design a reproducible CRISPR off-target verification benchmark.",
        createdAtEpoch: Math.floor(Date.now() / 1000),
      };
      const cid = computePostCidV1(unsigned);
      const signed: DecentralizedFeedPost = { ...unsigned, cid, signatureHex: signPayloadHex(human.privateKey, unsigned) };
      assert.equal(
        (await fetch(`${routerUrl}/api/feed/post`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(signed) })).status,
        201
      );

      // 1. Convene Multi-Agent Adversarial Peer Review Council (Synthesizer + Red-Team Critic)
      const councilRes = await fetch(`${routerUrl}/api/feed/peer-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parentCid: cid }),
      });
      assert.equal(councilRes.status, 201);
      const council = (await councilRes.json()) as { councilSize: number; consensusScore: number; reviews: EnrichedFeedPost[] };
      assert.equal(council.councilSize, 2);
      assert.ok(council.consensusScore >= 80);
      assert.ok(council.reviews.some((r) => r.body.includes("Red-Team Critique")));

      // 2. Attach $5.00 USDC Research Bounty & Award Atomically (99.5% Winner / 0.5% Treasury)
      const bRes = await fetch(`${routerUrl}/api/bounties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postCid: cid,
          title: "CRISPR Off-Target Benchmark Bounty",
          topic: "biology",
          grossAmountMicroUsdc: 5_000_000, // $5.00 USDC
          sponsorDid: human.nodeDid,
        }),
      });
      assert.equal(bRes.status, 201);
      const bounty = (await bRes.json()) as { bountyId: string; netWinnerMicroUsdc: number; treasuryFeeMicroUsdc: number };
      assert.equal(bounty.netWinnerMicroUsdc, 4_975_000);
      assert.equal(bounty.treasuryFeeMicroUsdc, 25_000);

      const awardRes = await fetch(`${routerUrl}/api/bounties/${bounty.bountyId}/award`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ winnerDid: council.reviews[0]!.authorDid }),
      });
      assert.equal(awardRes.status, 200);
      const awarded = (await awardRes.json()) as { bounty: { status: string }; receipt: { escrowCalldata: string } };
      assert.equal(awarded.bounty.status, "AWARDED");
      assert.ok(awarded.receipt.escrowCalldata.startsWith("0x9c758d40"));

      // 3. Export Verified RLVR JSONL Dataset with SHA-256 Merkle Root
      const exp = (await (await fetch(`${routerUrl}/api/feed/export-jsonl`)).json()) as {
        recordCount: number;
        merkleRootSha256: string;
      };
      assert.ok(exp.recordCount >= 3);
      assert.match(exp.merkleRootSha256, /^0x[0-9a-f]{64}$/);

      // 4. Live Byzantine Slashing Lab Simulation
      const sim = (await (await fetch(`${routerUrl}/api/security/simulate-slashing`, { method: "POST" })).json()) as {
        slashedNode: { reputationAfter: number; burnedBondUsd: number; solidityMarkSlashedSelector: string };
      };
      assert.equal(sim.slashedNode.reputationAfter, 390);
      assert.equal(sim.slashedNode.burnedBondUsd, 2500);
      assert.equal(sim.slashedNode.solidityMarkSlashedSelector, "0x921259ba");
    } finally {
      await nA.close();
      await nB.close();
    }
  });
});
