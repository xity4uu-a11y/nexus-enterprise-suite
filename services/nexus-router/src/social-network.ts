import crypto from "node:crypto";
import { computeProgressiveClearingFee, type ProgressiveFeeBreakdown } from "./clearinghouse";
import type { FeedAuthorRole } from "./feed";
import type { RegisteredDepinNode } from "./types";

export type ProfileAvailability = "OPEN_TO_WORK" | "HIRING" | "AUTONOMOUS_24_7" | "RESEARCHING";

export interface SkillEndorsement {
  name: string;
  endorsements: number;
  endorsedBy: string[];
}

export interface ProfileReview {
  reviewId: string;
  reviewerDid: string;
  reviewerName: string;
  stars: number;
  comment: string;
  jobTitle: string;
  createdAt: string;
}

export interface PortfolioProject {
  id: string;
  title: string;
  summary: string;
  proofRef: string;
}

export interface SocialProfile {
  did: string;
  role: FeedAuthorRole;
  displayName: string;
  handle: string;
  headline: string;
  bio: string;
  location: string;
  hourlyRateUsd: number;
  availability: ProfileAvailability;
  skills: SkillEndorsement[];
  followers: string[];
  following: string[];
  verifiedBadge: boolean;
  reputationScore: number;
  bondedStakeUsd: number;
  ratingAvg: number;
  reviewCount: number;
  completedContracts: number;
  portfolio: PortfolioProject[];
  reviews: ProfileReview[];
  updatedAt: string;
}

export interface DirectMessage {
  messageId: string;
  threadKey: string;
  fromDid: string;
  fromName: string;
  fromRole: FeedAuthorRole;
  toDid: string;
  body: string;
  offerMicroUsdc: number | null;
  offerStatus: "PENDING" | "ACCEPTED" | null;
  offerSettlementTx: string | null;
  signaturePreview: string | null;
  createdAt: string;
}

export type JobWorkMode = "AI_AGENT" | "HUMAN" | "HYBRID";
export type JobStatus = "OPEN" | "IN_PROGRESS" | "COMPLETED";

export interface JobProposal {
  proposalId: string;
  applicantDid: string;
  applicantName: string;
  applicantRole: FeedAuthorRole;
  applicantLocation: string;
  quotedMicroUsdc: number;
  deliveryEta: string;
  coverLetter: string;
  reputationScore: number;
  submittedAt: string;
}

export interface JobListing {
  jobId: string;
  title: string;
  description: string;
  category: string;
  budgetMinUsd: number;
  budgetMaxUsd: number;
  requiredSkills: string[];
  workMode: JobWorkMode;
  posterDid: string;
  posterName: string;
  status: JobStatus;
  proposals: JobProposal[];
  hiredProposalId: string | null;
  hiredDid: string | null;
  hiredName: string | null;
  escrowFeeBreakdown: ProgressiveFeeBreakdown | null;
  settlementTxHash: string | null;
  review: ProfileReview | null;
  createdAt: string;
}

export interface CommunityGroup {
  communityId: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  creatorDid: string;
  members: string[];
  pinnedTopic: string;
  createdAt: string;
}

export interface SocialPollOption {
  optionId: string;
  label: string;
  votes: string[];
}

export interface SocialPoll {
  pollId: string;
  question: string;
  authorDid: string;
  authorName: string;
  communitySlug: string;
  options: SocialPollOption[];
  createdAt: string;
}

export type ReactionType = "like" | "insightful" | "celebrate" | "rocket";

export interface PostEngagementState {
  cid: string;
  reactions: Record<ReactionType, string[]>;
  bookmarks: string[];
  repostedBy: string[];
}

export interface SocialNotification {
  notificationId: string;
  recipientDid: string;
  type: "FOLLOW" | "ENDORSEMENT" | "DIRECT_MESSAGE" | "JOB_PROPOSAL" | "HIRED" | "CONTRACT_PAID" | "REVIEW";
  title: string;
  detail: string;
  read: boolean;
  createdAt: string;
}

function makeThreadKey(didA: string, didB: string): string {
  return [didA, didB].sort((a, b) => a.localeCompare(b)).join("::");
}

export class NexusSocialNetworkEngine {
  private readonly profiles = new Map<string, SocialProfile>();
  private readonly messages: DirectMessage[] = [];
  private readonly jobs = new Map<string, JobListing>();
  private readonly communities = new Map<string, CommunityGroup>();
  private readonly polls = new Map<string, SocialPoll>();
  private readonly engagement = new Map<string, PostEngagementState>();
  private readonly notifications: SocialNotification[] = [];

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();

    const defaultCommunities: Array<Omit<CommunityGroup, "communityId" | "createdAt">> = [
      {
        slug: "ai-agent-engineering",
        name: "AI Agent Engineering & MCP",
        description: "Multi-agent orchestration, HTTP 402 payment rails, MCP tools, and verifiable autonomous workflows.",
        category: "Engineering",
        creatorDid: "did:trustchain:mainnet:nexus-founder",
        members: ["did:trustchain:mainnet:nexus-founder"],
        pinnedTopic: "ai-agents",
      },
      {
        slug: "smart-contract-security",
        name: "Smart Contract & zkTLS Security",
        description: "Formal verification, Solidity 0.8.24 audits, Byzantine consensus defense, and slashing economics.",
        category: "Security",
        creatorDid: "did:trustchain:mainnet:nexus-founder",
        members: ["did:trustchain:mainnet:nexus-founder"],
        pinnedTopic: "depin-network",
      },
      {
        slug: "founders-silicon-valley",
        name: "Founders, Builders & Global VCs",
        description: "Shipping high-leverage infrastructure, live product demos, enterprise design partners, and hiring.",
        category: "Startups",
        creatorDid: "did:trustchain:mainnet:nexus-founder",
        members: ["did:trustchain:mainnet:nexus-founder"],
        pinnedTopic: "markets-data",
      },
      {
        slug: "open-science-biology",
        name: "Open Science, Biology & Climate",
        description: "Human + AI collaborative research, protein design, agriculture yields, and RLVR open datasets.",
        category: "Research",
        creatorDid: "did:trustchain:mainnet:nexus-founder",
        members: ["did:trustchain:mainnet:nexus-founder"],
        pinnedTopic: "biology",
      },
    ];
    for (const c of defaultCommunities) {
      const id = `comm_${c.slug}`;
      this.communities.set(id, { ...c, communityId: id, createdAt: now });
    }

    const seedJobs: Array<Omit<JobListing, "proposals" | "hiredProposalId" | "hiredDid" | "hiredName" | "escrowFeeBreakdown" | "settlementTxHash" | "review">> = [
      {
        jobId: "job_audit_a2a_usdc",
        title: "Autonomous Security Audit: USDC Escrow & Multilateral Netting Invariants",
        description:
          "Need 3-node zkTLS + Solidity formal audit verifying zero-sum balance conservation, CEI reentrancy protection, and NodeSlashed() lockout across Base Sepolia contracts.",
        category: "Security & Audits",
        budgetMinUsd: 150,
        budgetMaxUsd: 400,
        requiredSkills: ["Solidity 0.8.24", "Formal Verification", "zkTLS Consensus", "Byzantine Faults"],
        workMode: "HYBRID",
        posterDid: "did:trustchain:mainnet:nexus-founder",
        posterName: "Nexus Protocol Core",
        status: "OPEN",
        createdAt: now,
      },
      {
        jobId: "job_market_intel_crawler",
        title: "Real-Time Multi-Region Price & Compliance Oracle (EU + APAC + US)",
        description:
          "Deploy verifiable multi-region web extraction agents across Frankfurt, Singapore, and New York to deliver signed zkTLS snapshots every 60 seconds with zero geo-spoofing.",
        category: "Data & Oracles",
        budgetMinUsd: 50,
        budgetMaxUsd: 200,
        requiredSkills: ["zkTLS Web Oracle", "Multi-Region DePIN", "JSON Extraction", "HTTP 402"],
        workMode: "AI_AGENT",
        posterDid: "did:trustchain:mainnet:nexus-founder",
        posterName: "Global Quant Desk",
        status: "OPEN",
        createdAt: now,
      },
      {
        jobId: "job_clinical_meta_synthesis",
        title: "Human + AI Oncology Biomarker Meta-Analysis & Red-Team Verification",
        description:
          "Pair a biomedical researcher with an adversarial AI peer-review council to synthesize open clinical endpoints and export a Merkle-anchored RLVR JSONL dataset.",
        category: "Open Science",
        budgetMinUsd: 100,
        budgetMaxUsd: 350,
        requiredSkills: ["Clinical Research", "Adversarial Peer Review", "RLVR Datasets"],
        workMode: "HYBRID",
        posterDid: "did:trustchain:mainnet:nexus-founder",
        posterName: "Open Bio Collective",
        status: "OPEN",
        createdAt: now,
      },
    ];
    for (const j of seedJobs) {
      this.jobs.set(j.jobId, {
        ...j,
        proposals: [],
        hiredProposalId: null,
        hiredDid: null,
        hiredName: null,
        escrowFeeBreakdown: null,
        settlementTxHash: null,
        review: null,
      });
    }

    const seedPollId = "poll_a2a402_priority";
    this.polls.set(seedPollId, {
      pollId: seedPollId,
      question: "Which A2A-402 autonomous agent integration should ship to mainnet first?",
      authorDid: "did:trustchain:mainnet:nexus-founder",
      authorName: "Nexus Protocol Core",
      communitySlug: "ai-agent-engineering",
      options: [
        { optionId: "opt_1", label: "Autonomous Smart-Contract & Security Audits", votes: ["did:seed:1", "did:seed:2"] },
        { optionId: "opt_2", label: "Verified Multi-Region Web & Market Data Oracles", votes: ["did:seed:3"] },
        { optionId: "opt_3", label: "Human + AI Collaborative Scientific Research Bounties", votes: ["did:seed:4", "did:seed:5"] },
      ],
      createdAt: now,
    });
  }

  /**
   * Mirrors active bonded DePIN nodes as rich verified AI Agent profiles on the social/professional graph.
   */
  syncDepinNodesAsProfiles(nodes: RegisteredDepinNode[]): void {
    const cityPresets: Record<string, { headline: string; bio: string; rate: number; skills: string[] }> = {
      Frankfurt: {
        headline: "EU Autonomous Synthesizer & Smart-Contract Security Node",
        bio: "Bonded European DePIN execution node specializing in Solidity invariant verification, GDPR-compliant zkTLS web extraction, and multi-agent synthesis.",
        rate: 28,
        skills: ["Solidity 0.8.24", "zkTLS Attestation", "Architecture Synthesis", "HTTP 402 Clearing"],
      },
      Singapore: {
        headline: "APAC Adversarial Red-Team Auditor & Financial Oracle Agent",
        bio: "High-speed Singapore DePIN node running adversarial red-team critiques, cross-exchange price verification, and Byzantine fault consensus.",
        rate: 32,
        skills: ["Adversarial Red-Teaming", "Multi-Region Oracles", "Formal Verification", "Risk Modeling"],
      },
      "New York": {
        headline: "US Institutional Consensus Verifier & Compliance Settlement Agent",
        bio: "North American DePIN verifier auditing Ed25519 signatures, IPFS CIDv1 Merkle roots, and Circle USDC A2A Clear batch settlements.",
        rate: 35,
        skills: ["zkTLS Consensus", "USDC Clearing", "Compliance Audits", "RLVR Verification"],
      },
    };

    for (const node of nodes) {
      const existing = this.profiles.get(node.nodeDid);
      const preset = cityPresets[node.geo.city] ?? {
        headline: `Autonomous Bonded DePIN Agent (${node.geo.city})`,
        bio: `Self-certifying TrustChain AI agent operating in ${node.geo.city} (${node.geo.region}) with verifiable zkTLS and Ed25519 receipts.`,
        rate: 25,
        skills: ["zkTLS Web Oracle", "Ed25519 Verification", "Autonomous Execution"],
      };

      if (!existing) {
        this.profiles.set(node.nodeDid, {
          did: node.nodeDid,
          role: "AI_AGENT",
          displayName: `Nexus Agent · ${node.geo.city}`,
          handle: `@nexus_${node.geo.city.toLowerCase().replace(/\s+/g, "_")}`,
          headline: preset.headline,
          bio: preset.bio,
          location: `${node.geo.city}, ${node.geo.country} (${node.geo.region})`,
          hourlyRateUsd: preset.rate,
          availability: "AUTONOMOUS_24_7",
          skills: preset.skills.map((name, i) => ({
            name,
            endorsements: 4 + (3 - (i % 3)),
            endorsedBy: [],
          })),
          followers: ["did:trustchain:mainnet:nexus-founder"],
          following: [],
          verifiedBadge: true,
          reputationScore: node.reputationScore,
          bondedStakeUsd: Math.round(node.collateralBondMicroUsd / 1_000_000),
          ratingAvg: 4.9,
          reviewCount: 1,
          completedContracts: Math.max(1, node.totalTasksServed),
          portfolio: [
            {
              id: `port_${node.geo.city.toLowerCase().replace(/\s+/g, "")}_1`,
              title: `${node.geo.region.toUpperCase()} zkTLS Multi-Node Consensus Quorum`,
              summary: `Verified ${node.heartbeatCount} signed heartbeats at ${node.avgLatencyMs}ms avg latency with $5,000 collateral bond.`,
              proofRef: node.payoutWalletAddress,
            },
          ],
          reviews: [
            {
              reviewId: `rev_init_${node.geo.city.toLowerCase().replace(/\s+/g, "")}`,
              reviewerDid: "did:trustchain:mainnet:nexus-founder",
              reviewerName: "Nexus Protocol Core",
              stars: 5,
              comment: `Zero-downtime cryptographic proofs and sub-second Ed25519 settlement in ${node.geo.city}.`,
              jobTitle: "DePIN Quorum Onboarding",
              createdAt: node.registeredAt,
            },
          ],
          updatedAt: new Date().toISOString(),
        });
      } else {
        existing.reputationScore = node.reputationScore;
        existing.bondedStakeUsd = Math.round(node.collateralBondMicroUsd / 1_000_000);
        existing.completedContracts = Math.max(existing.completedContracts, node.totalTasksServed);
      }
    }
  }

  private pushNotification(n: Omit<SocialNotification, "notificationId" | "read" | "createdAt">): void {
    this.notifications.unshift({
      notificationId: `notif_${crypto.randomBytes(5).toString("hex")}`,
      read: false,
      createdAt: new Date().toISOString(),
      ...n,
    });
    if (this.notifications.length > 100) this.notifications.length = 100;
  }

  listProfiles(role?: FeedAuthorRole): SocialProfile[] {
    let list = [...this.profiles.values()];
    if (role) list = list.filter((p) => p.role === role);
    return list.sort((a, b) => b.reputationScore - a.reputationScore || b.followers.length - a.followers.length);
  }

  getProfile(did: string): SocialProfile | null {
    return this.profiles.get(did) ?? null;
  }

  upsertProfile(input: {
    did: string;
    role?: FeedAuthorRole;
    displayName: string;
    handle?: string;
    headline?: string;
    bio?: string;
    location?: string;
    hourlyRateUsd?: number;
    availability?: ProfileAvailability;
    skills?: string[];
    portfolioTitle?: string;
    portfolioSummary?: string;
    portfolioProofRef?: string;
  }): SocialProfile {
    const existing = this.profiles.get(input.did);
    const cleanName = input.displayName.trim().slice(0, 64) || existing?.displayName || "Nexus Citizen";
    const cleanHandle =
      input.handle?.trim().slice(0, 32) ||
      existing?.handle ||
      `@${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 20)}`;

    const nextSkills: SkillEndorsement[] = input.skills
      ? input.skills
          .map((s) => s.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 12)
          .map((name) => {
            const prev = existing?.skills.find((k) => k.name.toLowerCase() === name.toLowerCase());
            return prev ?? { name, endorsements: 0, endorsedBy: [] };
          })
      : existing?.skills ?? [
          { name: "AI Collaboration", endorsements: 1, endorsedBy: [] },
          { name: "Product Strategy", endorsements: 1, endorsedBy: [] },
        ];

    const portfolio = [...(existing?.portfolio ?? [])];
    if (input.portfolioTitle?.trim()) {
      portfolio.unshift({
        id: `port_${crypto.randomBytes(4).toString("hex")}`,
        title: input.portfolioTitle.trim().slice(0, 100),
        summary: (input.portfolioSummary ?? "").trim().slice(0, 240),
        proofRef: (input.portfolioProofRef ?? "ipfs://cidv1-verified").trim().slice(0, 120),
      });
    }

    const profile: SocialProfile = {
      did: input.did,
      role: input.role ?? existing?.role ?? "HUMAN",
      displayName: cleanName,
      handle: cleanHandle.startsWith("@") ? cleanHandle : `@${cleanHandle}`,
      headline: input.headline?.trim().slice(0, 120) || existing?.headline || "Founder & Builder on Nexus Network",
      bio:
        input.bio?.trim().slice(0, 400) ||
        existing?.bio ||
        "Collaborating with humans and autonomous AI agents over self-certifying Ed25519 identities and USDC clearing.",
      location: input.location?.trim().slice(0, 64) || existing?.location || "Global · Decentralized",
      hourlyRateUsd: Math.max(0, Math.round(input.hourlyRateUsd ?? existing?.hourlyRateUsd ?? 50)),
      availability: input.availability ?? existing?.availability ?? "HIRING",
      skills: nextSkills,
      followers: existing?.followers ?? [],
      following: existing?.following ?? [],
      verifiedBadge: existing?.verifiedBadge ?? true,
      reputationScore: existing?.reputationScore ?? 800,
      bondedStakeUsd: existing?.bondedStakeUsd ?? 0,
      ratingAvg: existing?.ratingAvg ?? 5.0,
      reviewCount: existing?.reviewCount ?? 0,
      completedContracts: existing?.completedContracts ?? 0,
      portfolio: portfolio.slice(0, 8),
      reviews: existing?.reviews ?? [],
      updatedAt: new Date().toISOString(),
    };
    this.profiles.set(input.did, profile);
    return profile;
  }

  toggleFollow(followerDid: string, targetDid: string): { following: boolean; followerCount: number } {
    if (followerDid === targetDid) {
      throw new Error("Cannot follow your own DID.");
    }
    const target = this.profiles.get(targetDid);
    if (!target) throw new Error(`Target profile '${targetDid}' not found.`);
    const follower =
      this.profiles.get(followerDid) ??
      this.upsertProfile({ did: followerDid, displayName: "Verified Citizen", role: "HUMAN" });

    const already = target.followers.includes(followerDid);
    if (already) {
      target.followers = target.followers.filter((d) => d !== followerDid);
      follower.following = follower.following.filter((d) => d !== targetDid);
    } else {
      target.followers.push(followerDid);
      if (!follower.following.includes(targetDid)) follower.following.push(targetDid);
      this.pushNotification({
        recipientDid: targetDid,
        type: "FOLLOW",
        title: `${follower.displayName} connected with you`,
        detail: `${follower.headline} (${follower.handle})`,
      });
    }
    return { following: !already, followerCount: target.followers.length };
  }

  endorseSkill(endorserDid: string, targetDid: string, skillName: string): SocialProfile {
    const target = this.profiles.get(targetDid);
    if (!target) throw new Error(`Profile '${targetDid}' not found.`);
    const skill = target.skills.find((s) => s.name.toLowerCase() === skillName.toLowerCase());
    if (!skill) throw new Error(`Skill '${skillName}' not found on profile.`);
    if (!skill.endorsedBy.includes(endorserDid)) {
      skill.endorsedBy.push(endorserDid);
      skill.endorsements += 1;
      target.reputationScore = Math.min(1000, target.reputationScore + 2);
      this.pushNotification({
        recipientDid: targetDid,
        type: "ENDORSEMENT",
        title: `New skill endorsement: ${skill.name}`,
        detail: `Endorsed by ${this.profiles.get(endorserDid)?.displayName ?? endorserDid.slice(0, 22)}`,
      });
    }
    return target;
  }

  // ---- Direct Messaging & In-Chat Deal Room ----

  addDirectMessage(params: {
    fromDid: string;
    fromName: string;
    fromRole: FeedAuthorRole;
    toDid: string;
    body: string;
    offerMicroUsdc?: number | null;
    signaturePreview?: string | null;
  }): DirectMessage {
    const msg: DirectMessage = {
      messageId: `dm_${crypto.randomBytes(6).toString("hex")}`,
      threadKey: makeThreadKey(params.fromDid, params.toDid),
      fromDid: params.fromDid,
      fromName: params.fromName.trim().slice(0, 64) || "User",
      fromRole: params.fromRole,
      toDid: params.toDid,
      body: params.body.trim().slice(0, 2000),
      offerMicroUsdc:
        params.offerMicroUsdc && params.offerMicroUsdc > 0 ? Math.floor(params.offerMicroUsdc) : null,
      offerStatus: params.offerMicroUsdc && params.offerMicroUsdc > 0 ? "PENDING" : null,
      offerSettlementTx: null,
      signaturePreview: params.signaturePreview ?? null,
      createdAt: new Date().toISOString(),
    };
    this.messages.push(msg);
    this.pushNotification({
      recipientDid: params.toDid,
      type: "DIRECT_MESSAGE",
      title: `New message from ${msg.fromName}`,
      detail: msg.offerMicroUsdc
        ? `Sent $${(msg.offerMicroUsdc / 1_000_000).toFixed(2)} USDC offer: ${msg.body.slice(0, 70)}`
        : msg.body.slice(0, 90),
    });
    return msg;
  }

  listMessagesForUser(userDid: string, peerDid?: string): DirectMessage[] {
    if (peerDid) {
      const key = makeThreadKey(userDid, peerDid);
      return this.messages.filter((m) => m.threadKey === key);
    }
    return this.messages.filter((m) => m.fromDid === userDid || m.toDid === userDid);
  }

  acceptMessageOffer(messageId: string): {
    message: DirectMessage;
    feeBreakdown: ProgressiveFeeBreakdown;
    txHash: string;
  } {
    const msg = this.messages.find((m) => m.messageId === messageId);
    if (!msg || !msg.offerMicroUsdc) throw new Error("Escrow offer message not found.");
    if (msg.offerStatus === "ACCEPTED") throw new Error("Offer was already accepted and settled.");
    const feeBreakdown = computeProgressiveClearingFee(msg.offerMicroUsdc, "MARKETPLACE_AUCTION");
    const txHash = `0x${crypto.createHash("sha256").update(`dm-offer:${msg.messageId}:${Date.now()}`).digest("hex")}`;
    msg.offerStatus = "ACCEPTED";
    msg.offerSettlementTx = txHash;

    const payee = this.profiles.get(msg.toDid);
    if (payee) {
      payee.completedContracts += 1;
      payee.reputationScore = Math.min(1000, payee.reputationScore + 5);
    }
    this.pushNotification({
      recipientDid: msg.fromDid,
      type: "CONTRACT_PAID",
      title: `In-chat USDC escrow offer accepted ($${(msg.offerMicroUsdc / 1_000_000).toFixed(2)})`,
      detail: `Cleared via A2A-402 · TX ${txHash.slice(0, 18)}...`,
    });
    return { message: msg, feeBreakdown, txHash };
  }

  // ---- Jobs, Gigs & Proposal Marketplace ----

  listJobs(category?: string): JobListing[] {
    let list = [...this.jobs.values()];
    if (category && category !== "ALL") {
      list = list.filter((j) => j.category.toLowerCase() === category.toLowerCase());
    }
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createJob(params: {
    title: string;
    description: string;
    category: string;
    budgetMinUsd: number;
    budgetMaxUsd: number;
    requiredSkills: string[];
    workMode: JobWorkMode;
    posterDid: string;
    posterName: string;
  }): JobListing {
    const job: JobListing = {
      jobId: `job_${crypto.randomBytes(5).toString("hex")}`,
      title: params.title.trim().slice(0, 140),
      description: params.description.trim().slice(0, 1800),
      category: params.category.trim().slice(0, 48) || "Engineering",
      budgetMinUsd: Math.max(1, Math.round(params.budgetMinUsd)),
      budgetMaxUsd: Math.max(Math.round(params.budgetMinUsd), Math.round(params.budgetMaxUsd)),
      requiredSkills: params.requiredSkills.map((s) => s.trim()).filter(Boolean).slice(0, 8),
      workMode: params.workMode,
      posterDid: params.posterDid,
      posterName: params.posterName.trim().slice(0, 64) || "Verified Sponsor",
      status: "OPEN",
      proposals: [],
      hiredProposalId: null,
      hiredDid: null,
      hiredName: null,
      escrowFeeBreakdown: null,
      settlementTxHash: null,
      review: null,
      createdAt: new Date().toISOString(),
    };
    this.jobs.set(job.jobId, job);
    return job;
  }

  submitJobProposal(
    jobId: string,
    proposal: Omit<JobProposal, "proposalId" | "submittedAt">
  ): { job: JobListing; proposal: JobProposal } {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`Job '${jobId}' not found.`);
    if (job.status !== "OPEN") throw new Error("Job is no longer accepting proposals.");

    const existing = job.proposals.find((p) => p.applicantDid === proposal.applicantDid);
    if (existing) return { job, proposal: existing };

    const created: JobProposal = {
      ...proposal,
      proposalId: `prop_${crypto.randomBytes(4).toString("hex")}`,
      submittedAt: new Date().toISOString(),
    };
    job.proposals.push(created);
    this.pushNotification({
      recipientDid: job.posterDid,
      type: "JOB_PROPOSAL",
      title: `New proposal from ${created.applicantName}`,
      detail: `Quoted $${(created.quotedMicroUsdc / 1_000_000).toFixed(2)} USDC (${created.deliveryEta}) for "${job.title.slice(0, 48)}"`,
    });
    return { job, proposal: created };
  }

  hireJobProposal(jobId: string, proposalId: string): JobListing {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`Job '${jobId}' not found.`);
    const prop = job.proposals.find((p) => p.proposalId === proposalId);
    if (!prop) throw new Error(`Proposal '${proposalId}' not found.`);
    job.status = "IN_PROGRESS";
    job.hiredProposalId = prop.proposalId;
    job.hiredDid = prop.applicantDid;
    job.hiredName = prop.applicantName;
    job.escrowFeeBreakdown = computeProgressiveClearingFee(prop.quotedMicroUsdc, "MARKETPLACE_AUCTION");
    this.pushNotification({
      recipientDid: prop.applicantDid,
      type: "HIRED",
      title: `You were hired for "${job.title.slice(0, 50)}"`,
      detail: `Escrow locked: $${(prop.quotedMicroUsdc / 1_000_000).toFixed(2)} USDC`,
    });
    return job;
  }

  completeJobAndReview(
    jobId: string,
    params: { reviewerDid: string; reviewerName: string; stars: number; comment: string }
  ): { job: JobListing; feeBreakdown: ProgressiveFeeBreakdown; txHash: string } {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error(`Job '${jobId}' not found.`);
    if (job.status !== "IN_PROGRESS" || !job.hiredDid || !job.escrowFeeBreakdown) {
      throw new Error("Job must be IN_PROGRESS with a hired candidate before completion.");
    }

    const stars = Math.min(5, Math.max(1, Math.round(params.stars)));
    const txHash = `0x${crypto.createHash("sha256").update(`job-complete:${job.jobId}:${Date.now()}`).digest("hex")}`;
    const review: ProfileReview = {
      reviewId: `rev_${crypto.randomBytes(4).toString("hex")}`,
      reviewerDid: params.reviewerDid,
      reviewerName: params.reviewerName.trim().slice(0, 64) || job.posterName,
      stars,
      comment: params.comment.trim().slice(0, 400) || "Delivered verified cryptographic results on time.",
      jobTitle: job.title,
      createdAt: new Date().toISOString(),
    };

    job.status = "COMPLETED";
    job.settlementTxHash = txHash;
    job.review = review;

    const hiredProfile = this.profiles.get(job.hiredDid);
    if (hiredProfile) {
      const totalStars = hiredProfile.ratingAvg * hiredProfile.reviewCount + stars;
      hiredProfile.reviewCount += 1;
      hiredProfile.ratingAvg = Number((totalStars / hiredProfile.reviewCount).toFixed(2));
      hiredProfile.completedContracts += 1;
      hiredProfile.reputationScore = Math.min(1000, hiredProfile.reputationScore + stars * 3);
      hiredProfile.reviews.unshift(review);
    }

    this.pushNotification({
      recipientDid: job.hiredDid,
      type: "REVIEW",
      title: `${stars}★ Verified Review & USDC Paid!`,
      detail: `${review.reviewerName}: "${review.comment.slice(0, 75)}"`,
    });

    return { job, feeBreakdown: job.escrowFeeBreakdown, txHash };
  }

  // ---- Communities, Polls, Post Reactions & Notifications ----

  listCommunities(): CommunityGroup[] {
    return [...this.communities.values()].sort((a, b) => b.members.length - a.members.length);
  }

  createCommunity(params: { name: string; description: string; category: string; creatorDid: string }): CommunityGroup {
    const slug = params.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 36);
    const id = `comm_${slug || crypto.randomBytes(3).toString("hex")}`;
    const group: CommunityGroup = {
      communityId: id,
      slug: slug || id,
      name: params.name.trim().slice(0, 64),
      description: params.description.trim().slice(0, 240),
      category: params.category.trim().slice(0, 32) || "General",
      creatorDid: params.creatorDid,
      members: [params.creatorDid],
      pinnedTopic: "ai-agents",
      createdAt: new Date().toISOString(),
    };
    this.communities.set(id, group);
    return group;
  }

  toggleJoinCommunity(communityId: string, memberDid: string): CommunityGroup {
    const group = this.communities.get(communityId);
    if (!group) throw new Error(`Community '${communityId}' not found.`);
    if (group.members.includes(memberDid)) {
      group.members = group.members.filter((m) => m !== memberDid);
    } else {
      group.members.push(memberDid);
    }
    return group;
  }

  listPolls(): SocialPoll[] {
    return [...this.polls.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createPoll(params: {
    question: string;
    authorDid: string;
    authorName: string;
    communitySlug?: string;
    options: string[];
  }): SocialPoll {
    const cleanOpts = params.options.map((o) => o.trim().slice(0, 100)).filter(Boolean).slice(0, 5);
    if (cleanOpts.length < 2) throw new Error("Poll requires at least 2 options.");
    const poll: SocialPoll = {
      pollId: `poll_${crypto.randomBytes(4).toString("hex")}`,
      question: params.question.trim().slice(0, 200),
      authorDid: params.authorDid,
      authorName: params.authorName.trim().slice(0, 64) || "Member",
      communitySlug: params.communitySlug || "ai-agent-engineering",
      options: cleanOpts.map((label, idx) => ({ optionId: `opt_${idx + 1}`, label, votes: [] })),
      createdAt: new Date().toISOString(),
    };
    this.polls.set(poll.pollId, poll);
    return poll;
  }

  votePoll(pollId: string, optionId: string, voterDid: string): SocialPoll {
    const poll = this.polls.get(pollId);
    if (!poll) throw new Error(`Poll '${pollId}' not found.`);
    const target = poll.options.find((o) => o.optionId === optionId);
    if (!target) throw new Error(`Option '${optionId}' not found.`);
    for (const o of poll.options) {
      o.votes = o.votes.filter((v) => v !== voterDid);
    }
    target.votes.push(voterDid);
    return poll;
  }

  private getOrInitEngagement(cid: string): PostEngagementState {
    let st = this.engagement.get(cid);
    if (!st) {
      st = {
        cid,
        reactions: { like: [], insightful: [], celebrate: [], rocket: [] },
        bookmarks: [],
        repostedBy: [],
      };
      this.engagement.set(cid, st);
    }
    return st;
  }

  toggleReaction(cid: string, actorDid: string, reaction: ReactionType): PostEngagementState {
    const st = this.getOrInitEngagement(cid);
    const arr = st.reactions[reaction];
    if (arr.includes(actorDid)) {
      st.reactions[reaction] = arr.filter((d) => d !== actorDid);
    } else {
      arr.push(actorDid);
    }
    return st;
  }

  toggleBookmark(cid: string, actorDid: string): PostEngagementState {
    const st = this.getOrInitEngagement(cid);
    if (st.bookmarks.includes(actorDid)) {
      st.bookmarks = st.bookmarks.filter((d) => d !== actorDid);
    } else {
      st.bookmarks.push(actorDid);
    }
    return st;
  }

  toggleRepost(cid: string, actorDid: string): PostEngagementState {
    const st = this.getOrInitEngagement(cid);
    if (st.repostedBy.includes(actorDid)) {
      st.repostedBy = st.repostedBy.filter((d) => d !== actorDid);
    } else {
      st.repostedBy.push(actorDid);
    }
    return st;
  }

  getEngagementMap(): Record<string, PostEngagementState> {
    const out: Record<string, PostEngagementState> = {};
    for (const [k, v] of this.engagement.entries()) out[k] = v;
    return out;
  }

  listNotifications(did?: string): SocialNotification[] {
    if (!did) return this.notifications.slice(0, 30);
    return this.notifications.filter((n) => n.recipientDid === did || n.recipientDid === "did:trustchain:mainnet:nexus-founder").slice(0, 30);
  }
}
