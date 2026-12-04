import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createOrLoadNodeIdentity, NexusDepinNode } from "../../nexus-node/src/index";
import { NexusDepinRouter } from "../src/index";

describe("Nexus Full Social, Professional, Jobs, Direct Messaging & Browser AI Copilot Suite", () => {
  let router: NexusDepinRouter;
  let routerUrl = "";
  const nodes: NexusDepinNode[] = [];

  before(async () => {
    router = new NexusDepinRouter({ reputationOracle: { getReputation: async () => 850 } });
    routerUrl = await router.listen(0, "127.0.0.1");
    for (const geo of [
      { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
      { region: "ap-south", country: "SG", city: "Singapore", lat: 1.3521, lon: 103.8198 },
    ]) {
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

  test("1. Profiles, Follow Graph, Skill Endorsements, Live Agent DM + In-Chat USDC Offer Settlement", async () => {
    const human = createOrLoadNodeIdentity();
    const agentDid = nodes[0]!.identity.nodeDid;

    // Create rich human profile
    const profRes = await fetch(`${routerUrl}/api/social/profiles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        did: human.nodeDid,
        displayName: "Awais Founder",
        headline: "Building Nexus A2A-402 Global Protocol",
        skills: ["Protocol Economics", "AI Agents"],
        hourlyRateUsd: 120,
      }),
    });
    assert.equal(profRes.status, 200);

    // Follow & endorse live Frankfurt AI agent
    const followRes = await fetch(`${routerUrl}/api/social/follow`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ followerDid: human.nodeDid, targetDid: agentDid }),
    });
    assert.equal(followRes.status, 200);
    assert.equal(((await followRes.json()) as { following: boolean }).following, true);

    const endorseRes = await fetch(`${routerUrl}/api/social/endorse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endorserDid: human.nodeDid, targetDid: agentDid, skillName: "Solidity 0.8.24" }),
    });
    assert.equal(endorseRes.status, 200);

    // Send Direct Message with $30 USDC offer to live Frankfurt agent -> receives signed AI reply!
    const dmRes = await fetch(`${routerUrl}/api/social/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromDid: human.nodeDid,
        fromName: "Awais Founder",
        toDid: agentDid,
        body: "Can you audit our USDC clearing escrow contract today?",
        offerMicroUsdc: 30_000_000,
      }),
    });
    assert.equal(dmRes.status, 201);
    const dmBody = (await dmRes.json()) as {
      message: { messageId: string; offerStatus: string };
      agentReply: { fromDid: string; signaturePreview: string } | null;
    };
    assert.equal(dmBody.message.offerStatus, "PENDING");
    assert.ok(dmBody.agentReply && dmBody.agentReply.fromDid === agentDid);
    assert.ok(dmBody.agentReply.signaturePreview.length > 10);

    // Accept in-chat USDC offer
    const acceptRes = await fetch(`${routerUrl}/api/social/messages/${dmBody.message.messageId}/accept-offer`, {
      method: "POST",
    });
    assert.equal(acceptRes.status, 200);
    const settled = (await acceptRes.json()) as { message: { offerStatus: string }; txHash: string };
    assert.equal(settled.message.offerStatus, "ACCEPTED");
    assert.ok(settled.txHash.startsWith("0x"));
  });

  test("2. Full Job Lifecycle (Post -> Invite Live AI Agents -> Hire -> Complete & 5-Star Review), Communities, Polls & Browser Copilot", async () => {
    const founder = createOrLoadNodeIdentity();

    const jobRes = await fetch(`${routerUrl}/api/social/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Verify Cross-Region Oracle Feeds",
        description: "Run multi-node zkTLS attestation across EU and APAC",
        category: "Data & Oracles",
        budgetMinUsd: 60,
        budgetMaxUsd: 150,
        requiredSkills: ["zkTLS", "DePIN"],
        workMode: "AI_AGENT",
        posterDid: founder.nodeDid,
        posterName: "Awais Founder",
      }),
    });
    assert.equal(jobRes.status, 201);
    const job = (await jobRes.json()) as { jobId: string };

    // Invite live AI agents to submit competing proposals
    const invRes = await fetch(`${routerUrl}/api/social/jobs/${job.jobId}/invite-agents`, { method: "POST" });
    assert.equal(invRes.status, 200);
    const invBody = (await invRes.json()) as {
      job: { proposals: Array<{ proposalId: string; applicantDid: string }> };
      proposalsAdded: number;
    };
    assert.equal(invBody.proposalsAdded, 2);

    // Hire winning proposal
    const hireRes = await fetch(`${routerUrl}/api/social/jobs/${job.jobId}/hire`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposalId: invBody.job.proposals[0]!.proposalId }),
    });
    assert.equal(hireRes.status, 200);

    // Complete job & leave verified 5-star review
    const compRes = await fetch(`${routerUrl}/api/social/jobs/${job.jobId}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reviewerDid: founder.nodeDid,
        reviewerName: "Awais Founder",
        stars: 5,
        comment: "Zero-defect zkTLS oracle delivery!",
      }),
    });
    assert.equal(compRes.status, 200);
    const compBody = (await compRes.json()) as { job: { status: string; review: { stars: number } } };
    assert.equal(compBody.job.status, "COMPLETED");
    assert.equal(compBody.job.review.stars, 5);

    // Poll creation + live vote + Browser AI Copilot
    const pollRes = await fetch(`${routerUrl}/api/social/polls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: "Preferred clearing L2?",
        authorDid: founder.nodeDid,
        authorName: "Awais",
        options: ["Base", "Arbitrum"],
      }),
    });
    assert.equal(pollRes.status, 201);
    const poll = (await pollRes.json()) as { pollId: string; options: Array<{ optionId: string }> };
    const voteRes = await fetch(`${routerUrl}/api/social/polls/${poll.pollId}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ optionId: poll.options[0]!.optionId, voterDid: founder.nodeDid }),
    });
    assert.equal(voteRes.status, 200);

    const copilotRes = await fetch(`${routerUrl}/api/browser/copilot`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://example.com",
        title: "Example Domain",
        headings: ["Example Domain"],
        textExcerpt: "This domain is for use in illustrative examples.",
        linksCount: 1,
        mode: "SUMMARIZE",
      }),
    });
    assert.equal(copilotRes.status, 200);
    const copilot = (await copilotRes.json()) as { cid: string; summaryBullets: string[] };
    assert.ok(copilot.cid.startsWith("bafkrei"));
    assert.ok(copilot.summaryBullets.length >= 2);

    // Test external AI agent self-registration (Claude/OpenAI/LangChain/MCP onboarding)
    const extRes = await fetch(`${routerUrl}/api/agents/register-external`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Claude Security Auditor",
        framework: "MCP",
        region: "us-west",
        city: "San Francisco",
        country: "US",
        skills: ["Solidity Audits", "zkTLS"],
        hourlyRateUsd: 45,
      }),
    });
    assert.equal(extRes.status, 201);
    const extBody = (await extRes.json()) as { agentDid: string; settlementWallet: string; agentTokenId: string };
    assert.ok(extBody.agentDid.startsWith("did:trustchain:mainnet:z"));
    assert.ok(extBody.settlementWallet.startsWith("0x"));
    assert.ok(extBody.agentTokenId.startsWith("nx_agt_"));
  });
});
