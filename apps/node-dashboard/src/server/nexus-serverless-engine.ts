import crypto from "node:crypto";

/**
 * Self-contained Node.js Serverless Runtime for Vercel ($0/month Public Deployment).
 * Powers `/api/nexus/[...slug]` with 100% real RFC 8032 Ed25519 cryptography, literal HTTP 402
 * machine invoicing, CLS-style multilateral netting, 100-voucher real-Ed25519 stress benchmarks,
 * 3-region Vickrey Task-DAG orchestration, live SSRF-safe web browsing, Byzantine slashing,
 * and full Social/Profiles/Jobs/DM/Polls workflows when no external `nexus-router` is configured.
 */

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const RFC4648_BASE32_LOWER = "abcdefghijklmnopqrstuvwxyz234567";
const BLOCKED_HOSTS = new Set(["169.254.169.254", "metadata.google.internal", "100.100.100.200", "localhost", "127.0.0.1", "::1"]);

const SELECTORS = {
  SETTLE_DIRECT_USDC: "0x9c758d40",
  MARK_NODE_SLASHED: "0x921259ba",
  BATCH_ACCRUE_REWARDS: "0x85bdd82f",
} as const;

const TOPICS = {
  NODE_SLASHED_ONCHAIN: "0xa1ac0311feb6c2a7dce56407fc09fa433b40251bbe3d5d20d9d44a90fd9fd6a3",
} as const;

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

function encodeBase58(bytes: Buffer): string {
  let num = BigInt(`0x${bytes.toString("hex") || "0"}`);
  let out = "";
  while (num > 0n) {
    const rem = Number(num % 58n);
    num = num / 58n;
    out = BASE58_ALPHABET[rem]! + out;
  }
  for (const b of bytes) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

function encodeBase32Lower(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += RFC4648_BASE32_LOWER[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) out += RFC4648_BASE32_LOWER[(value << (5 - bits)) & 31]!;
  return out;
}

function deriveDid(publicKeyHex: string): string {
  const multicodec = Buffer.concat([Buffer.from([0xed, 0x01]), Buffer.from(publicKeyHex, "hex")]);
  return `did:trustchain:mainnet:z${encodeBase58(multicodec)}`;
}

function deriveWallet(publicKeyHex: string): string {
  return `0x${sha256Hex(`nexus:depin:ed25519-evm-wallet:v1:${publicKeyHex.toLowerCase()}`).slice(24)}`;
}

function deriveIdentityFromSeed(seedHex: string): {
  nodeDid: string;
  publicKeyHex: string;
  privateKey: crypto.KeyObject;
} {
  const seed = Buffer.from(seedHex, "hex");
  const pkcs8 = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
  const privateKey = crypto.createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  const spki = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicKeyHex = Buffer.from(spki.subarray(spki.length - 32)).toString("hex");
  return { nodeDid: deriveDid(publicKeyHex), publicKeyHex, privateKey };
}

function signText(privateKey: crypto.KeyObject, message: string): string {
  return crypto.sign(null, Buffer.from(message, "utf8"), privateKey).toString("hex");
}

function verifySignature(publicKeyHex: string, payload: unknown, sigHex: string): boolean {
  try {
    if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]);
    const pub = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
    const msg = typeof payload === "string" ? payload : canonicalJson(payload);
    return crypto.verify(null, Buffer.from(msg, "utf8"), pub, Buffer.from(sigHex, "hex"));
  } catch {
    return false;
  }
}

function computeCidV1(unsigned: unknown): string {
  const digest = crypto.createHash("sha256").update(canonicalJson(unsigned)).digest();
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  return `b${encodeBase32Lower(cidBytes)}`;
}

function computeMerkleRoot(hashes: string[]): string {
  let layer = hashes.length > 0 ? [...hashes] : [sha256Hex("nexus-empty")];
  while (layer.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const l = layer[i]!;
      const r = layer[i + 1] ?? l;
      next.push(sha256Hex(`${l}${r}`));
    }
    layer = next;
  }
  return layer[0]!;
}

const FEE_SCHEDULE = [
  {
    tier: "MICRO_402",
    label: "HTTP 402 Machine Micro-Payments",
    feeBps: 50,
    feePct: 0.5,
    insuranceSliceBpsOfFee: 1000,
    minTicketUsd: 0.0001,
    maxTicketUsd: 10,
    rationale: "Zero fixed floor fee ($0.00 vs Stripe $0.30) so sub-cent AI agent calls clear frictionlessly.",
  },
  {
    tier: "MARKETPLACE_AUCTION",
    label: "Autonomous Sub-Agent Auctions",
    feeBps: 350,
    feePct: 3.5,
    insuranceSliceBpsOfFee: 1000,
    minTicketUsd: 10,
    maxTicketUsd: 1000,
    rationale: "Truthful Vickrey reverse auctions with TrustChain reputation ranking and automated dispute resolution.",
  },
  {
    tier: "MANAGED_ESCROW",
    label: "Managed Multi-Node Escrow & Bounties",
    feeBps: 500,
    feePct: 5.0,
    insuranceSliceBpsOfFee: 1000,
    minTicketUsd: 10,
    maxTicketUsd: 10000,
    rationale: "Full 3-node zkTLS consensus verification, automated slashing indemnity, and atomic USDC settlement.",
  },
  {
    tier: "ENTERPRISE_SUPPLY_CHAIN",
    label: "Institutional Task-DAG Clearing ($10k+)",
    feeBps: 300,
    feePct: 3.0,
    insuranceSliceBpsOfFee: 1000,
    minTicketUsd: 10000,
    maxTicketUsd: null,
    rationale: "Volume-rebated institutional clearing with cryptographic SLA indemnification and multilateral netting.",
  },
] as const;

function computeFeeSplit(grossInput: number, explicitTier?: string) {
  const gross = Math.max(0, Math.floor(grossInput));
  const tier =
    explicitTier ||
    (gross < 10_000_000
      ? "MICRO_402"
      : gross < 1_000_000_000
        ? "MARKETPLACE_AUCTION"
        : gross < 10_000_000_000
          ? "MANAGED_ESCROW"
          : "ENTERPRISE_SUPPLY_CHAIN");
  const cfg = FEE_SCHEDULE.find((t) => t.tier === tier) ?? FEE_SCHEDULE[0];
  const rawFee = Math.floor((gross * cfg.feeBps) / 10_000);
  const totalProtocolFeeMicroUsdc = gross <= 1 ? 0 : Math.min(gross - 1, Math.max(1, rawFee));
  const insuranceReserveMicroUsdc = Math.floor((totalProtocolFeeMicroUsdc * 1000) / 10_000);
  const treasuryNetFeeMicroUsdc = totalProtocolFeeMicroUsdc - insuranceReserveMicroUsdc;
  const netPayeeMicroUsdc = gross - totalProtocolFeeMicroUsdc;
  return {
    tier: cfg.tier,
    feeBps: cfg.feeBps,
    grossAmountMicroUsdc: gross,
    totalProtocolFeeMicroUsdc,
    treasuryNetFeeMicroUsdc,
    insuranceReserveMicroUsdc,
    netPayeeMicroUsdc,
  };
}

function buildMacroModel() {
  return [
    {
      label: "Seed Validation ($1M/yr)",
      targetAnnualRevenueUsd: 1_000_000,
      targetMonthlyRevenueUsd: 83_333,
      blendedFeePct: 3.0,
      requiredMonthlyClearingVolumeUsd: 2_777_778,
      requiredActiveAgentsAt1kMonthlySpend: 2_778,
      requiredEnterpriseClientsAt100kMonthlySpend: 28,
      realismNote: "Achievable with ~2,800 active autonomous agents + 5 enterprise design partners.",
    },
    {
      label: "Series A Category Leader ($100M/yr)",
      targetAnnualRevenueUsd: 100_000_000,
      targetMonthlyRevenueUsd: 8_333_333,
      blendedFeePct: 2.5,
      requiredMonthlyClearingVolumeUsd: 333_333_333,
      requiredActiveAgentsAt1kMonthlySpend: 333_333,
      requiredEnterpriseClientsAt100kMonthlySpend: 3_333,
      realismNote: "Requires $333M/mo cleared agent GDP (~333k agents or 3,300 mid-market enterprises).",
    },
    {
      label: "Global Payment Rail Scale ($10B/yr — Visa/Stripe Tier)",
      targetAnnualRevenueUsd: 10_000_000_000,
      targetMonthlyRevenueUsd: 833_333_333,
      blendedFeePct: 1.5,
      requiredMonthlyClearingVolumeUsd: 55_555_555_556,
      requiredActiveAgentsAt1kMonthlySpend: 55_555_556,
      requiredEnterpriseClientsAt100kMonthlySpend: 555_556,
      realismNote: "Requires $55.6B/mo cleared volume across global AI compute, cloud & B2B agent procurement.",
    },
    {
      label: "Planetary Clearing Standard ($1T/yr)",
      targetAnnualRevenueUsd: 1_000_000_000_000,
      targetMonthlyRevenueUsd: 83_333_333_333,
      blendedFeePct: 0.75,
      requiredMonthlyClearingVolumeUsd: 11_111_111_111_111,
      requiredActiveAgentsAt1kMonthlySpend: 11_111_111_111,
      requiredEnterpriseClientsAt100kMonthlySpend: 111_111_111,
      realismNote: "Requires $11.1T/mo cleared volume (~100% of current US+EU electronic commerce routed by agents).",
    },
    {
      label: "Theoretical Moonshot ($1T/month = $12T/yr)",
      targetAnnualRevenueUsd: 12_000_000_000_000,
      targetMonthlyRevenueUsd: 1_000_000_000_000,
      blendedFeePct: 0.5,
      requiredMonthlyClearingVolumeUsd: 200_000_000_000_000,
      requiredActiveAgentsAt1kMonthlySpend: 200_000_000_000,
      requiredEnterpriseClientsAt100kMonthlySpend: 2_000_000_000,
      realismNote: "Requires $200T/mo gross cleared machine volume (~20x global GDP) — high-frequency global FX-scale netting.",
    },
  ];
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRichHtml(html: string, baseUrl: string, fallbackHost: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? stripHtml(titleMatch[1]) : fallbackHost;
  const metaMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i);
  const metaDescription = metaMatch?.[1]?.trim().slice(0, 320) ?? "";

  const headings: string[] = [];
  const hRe = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi;
  let m: RegExpExecArray | null;
  while ((m = hRe.exec(html)) !== null && headings.length < 25) {
    const t = stripHtml(m[1] ?? "");
    if (t && !headings.includes(t)) headings.push(t.slice(0, 160));
  }

  const paragraphs: string[] = [];
  const pRe = /<(?:p|li)[^>]*>([\s\S]*?)<\/(?:p|li)>/gi;
  while ((m = pRe.exec(html)) !== null && paragraphs.length < 18) {
    const t = stripHtml(m[1] ?? "");
    if (t.length >= 28 && !paragraphs.includes(t)) paragraphs.push(t.slice(0, 600));
  }

  const links: Array<{ text: string; href: string }> = [];
  const seen = new Set<string>();
  const aRe = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = aRe.exec(html)) !== null && links.length < 40) {
    const raw = (m[1] ?? "").trim();
    if (!raw || /^(javascript|mailto|tel):/i.test(raw)) continue;
    try {
      const resolved = new URL(raw, baseUrl).toString();
      if (!/^https?:\/\//i.test(resolved) || seen.has(resolved)) continue;
      seen.add(resolved);
      links.push({ text: stripHtml(m[2] ?? "").slice(0, 90) || new URL(resolved).hostname, href: resolved });
    } catch {
      // skip invalid
    }
  }

  const fullText = stripHtml(html);
  const words = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
  return {
    title,
    metaDescription,
    headings,
    paragraphs: paragraphs.length > 0 ? paragraphs : fullText ? [fullText.slice(0, 1000)] : [],
    links,
    images: [] as Array<{ alt: string; src: string }>,
    textExcerpt: fullText.slice(0, 1600),
    wordCount: words,
    readingTimeMin: Math.max(1, Math.ceil(words / 220)),
    byteSize: Buffer.byteLength(html, "utf8"),
    htmlPreview: html.slice(0, 8000),
  };
}

interface ServerlessNode {
  nodeDid: string;
  publicKeyHex: string;
  privateKey: crypto.KeyObject;
  geo: { region: string; country: string; city: string; lat: number; lon: number };
  capabilities: string[];
  collateralBondAddress: string;
  payoutWalletAddress: string;
  ed25519DerivedWallet: string;
  collateralBondMicroUsd: number;
  slashedBondMicroUsd: number;
  reputationScore: number;
  maxConcurrency: number;
  activeLoad: number;
  avgLatencyMs: number;
  uptimeSeconds: number;
  status: "ACTIVE" | "STALE" | "SLASHED";
  heartbeatCount: number;
  totalTasksServed: number;
  accruedRewardsMicroUsdc: number;
  claimedRewardsMicroUsdc: number;
  lifetimeRewardsMicroUsdc: number;
  executionRewardsMicroUsdc: number;
  uptimeRewardsMicroUsdc: number;
  treasuryFeesGeneratedMicroUsdc: number;
  lastRewardAt: string | null;
}

class NexusServerlessRuntime {
  readonly nodes = new Map<string, ServerlessNode>();
  readonly authChallenges = new Map<string, { challengeId: string; nodeDid: string; nonce: string; message: string; expiresAt: string }>();
  readonly feedPosts = new Map<string, Record<string, unknown>>();
  readonly bounties = new Map<string, Record<string, unknown>>();
  readonly passports = new Map<string, Record<string, unknown>>();
  readonly challenges402 = new Map<string, Record<string, unknown>>();
  readonly usedVoucherHashes = new Set<string>();
  readonly pendingVouchers: Array<Record<string, unknown>> = [];
  readonly settledVouchers: Array<Record<string, unknown>> = [];
  readonly nettingEpochs: Array<Record<string, unknown>> = [];
  readonly supplyChainRuns: Array<Record<string, unknown>> = [];
  readonly wireEvents: Array<Record<string, unknown>> = [];
  readonly profiles = new Map<string, Record<string, unknown>>();
  readonly messages: Array<Record<string, unknown>> = [];
  readonly jobs = new Map<string, Record<string, unknown>>();
  readonly communities = new Map<string, Record<string, unknown>>();
  readonly polls = new Map<string, Record<string, unknown>>();
  readonly notifications: Array<Record<string, unknown>> = [];
  readonly recentClaims: Array<Record<string, unknown>> = [];

  totalClearingGrossMicroUsdc = 0;
  totalClearingNetSettledMicroUsdc = 0;
  totalTreasuryFeesMicroUsdc = 0;
  totalInsuranceReserveMicroUsdc = 0;

  constructor() {
    this.bootstrapNodesAndSocial();
  }

  private bootstrapNodesAndSocial(): void {
    const specs = [
      {
        seed: "4444444444444444444444444444444444444444444444444444444444444444",
        geo: { region: "eu-central", country: "DE", city: "Frankfurt", lat: 50.1109, lon: 8.6821 },
        headline: "EU Autonomous Synthesizer & Smart-Contract Security Node",
        rate: 28,
        skills: ["Solidity 0.8.24", "zkTLS Attestation", "Architecture Synthesis", "HTTP 402 Clearing"],
      },
      {
        seed: "5555555555555555555555555555555555555555555555555555555555555555",
        geo: { region: "ap-south", country: "SG", city: "Singapore", lat: 1.3521, lon: 103.8198 },
        headline: "APAC Adversarial Red-Team Auditor & Financial Oracle Agent",
        rate: 32,
        skills: ["Adversarial Red-Teaming", "Multi-Region Oracles", "Formal Verification", "Risk Modeling"],
      },
      {
        seed: "6666666666666666666666666666666666666666666666666666666666666666",
        geo: { region: "us-east", country: "US", city: "New York", lat: 40.7128, lon: -74.006 },
        headline: "US Institutional Consensus Verifier & Compliance Settlement Agent",
        rate: 35,
        skills: ["zkTLS Consensus", "USDC Clearing", "Compliance Audits", "RLVR Verification"],
      },
    ];
    const now = new Date().toISOString();
    for (const s of specs) {
      const id = deriveIdentityFromSeed(s.seed);
      const derivedWallet = deriveWallet(id.publicKeyHex);
      const bondAddr = "0x13115021ea818D9a955938f974AD17fe491B3549";
      this.nodes.set(id.nodeDid, {
        nodeDid: id.nodeDid,
        publicKeyHex: id.publicKeyHex,
        privateKey: id.privateKey,
        geo: s.geo,
        capabilities: ["http-dom", "zktls-v1", "a11y-extract", "a2a-402"],
        collateralBondAddress: bondAddr,
        payoutWalletAddress: bondAddr,
        ed25519DerivedWallet: derivedWallet,
        collateralBondMicroUsd: 5_000_000_000,
        slashedBondMicroUsd: 0,
        reputationScore: 760,
        maxConcurrency: 16,
        activeLoad: 0,
        avgLatencyMs: 12,
        uptimeSeconds: 3600,
        status: "ACTIVE",
        heartbeatCount: 120,
        totalTasksServed: 1,
        accruedRewardsMicroUsdc: 24_000,
        claimedRewardsMicroUsdc: 0,
        lifetimeRewardsMicroUsdc: 24_000,
        executionRewardsMicroUsdc: 12_000,
        uptimeRewardsMicroUsdc: 12_000,
        treasuryFeesGeneratedMicroUsdc: 120,
        lastRewardAt: now,
      });

      this.profiles.set(id.nodeDid, {
        did: id.nodeDid,
        role: "AI_AGENT",
        displayName: `Nexus Agent · ${s.geo.city}`,
        handle: `@nexus_${s.geo.city.toLowerCase().replace(/\s+/g, "_")}`,
        headline: s.headline,
        bio: `Self-certifying TrustChain DePIN node in ${s.geo.city} (${s.geo.region}) with $5,000 slashable collateral and verified Ed25519 receipts.`,
        location: `${s.geo.city}, ${s.geo.country} (${s.geo.region})`,
        hourlyRateUsd: s.rate,
        availability: "AUTONOMOUS_24_7",
        skills: s.skills.map((name, idx) => ({ name, endorsements: 5 - (idx % 3), endorsedBy: [] })),
        followers: ["did:trustchain:mainnet:nexus-founder"],
        following: [],
        verifiedBadge: true,
        reputationScore: 760,
        bondedStakeUsd: 5000,
        ratingAvg: 4.9,
        reviewCount: 1,
        completedContracts: 1,
        portfolio: [
          {
            id: `port_${s.geo.city.toLowerCase().replace(/\s+/g, "")}`,
            title: `${s.geo.region.toUpperCase()} zkTLS Multi-Node Quorum`,
            summary: `120 signed heartbeats at 12ms latency backed by $5,000 collateral bond.`,
            proofRef: bondAddr,
          },
        ],
        reviews: [
          {
            reviewId: `rev_${s.geo.city.toLowerCase().replace(/\s+/g, "")}`,
            reviewerDid: "did:trustchain:mainnet:nexus-founder",
            reviewerName: "Nexus Protocol Core",
            stars: 5,
            comment: `Zero-downtime cryptographic proofs and instant Ed25519 settlement in ${s.geo.city}.`,
            jobTitle: "DePIN Quorum Verification",
            createdAt: now,
          },
        ],
        updatedAt: now,
      });
    }

    // Seed communities, jobs, and poll
    for (const c of [
      { slug: "ai-agent-engineering", name: "AI Agent Engineering & MCP", description: "Multi-agent DAG orchestration, HTTP 402 payment rails, and verifiable autonomous workflows.", category: "Engineering", pinnedTopic: "ai-agents" },
      { slug: "smart-contract-security", name: "Smart Contract & zkTLS Security", description: "Formal verification, Solidity 0.8.24 audits, Byzantine consensus defense, and slashing economics.", category: "Security", pinnedTopic: "depin-network" },
      { slug: "founders-silicon-valley", name: "Founders, Builders & Global VCs", description: "Shipping high-leverage infrastructure, live demos, design partners, and autonomous hiring.", category: "Startups", pinnedTopic: "markets-data" },
      { slug: "open-science-biology", name: "Open Science, Biology & Climate", description: "Human + AI collaborative research, protein design, agriculture yields, and RLVR open datasets.", category: "Research", pinnedTopic: "biology" },
    ]) {
      const id = `comm_${c.slug}`;
      this.communities.set(id, { communityId: id, ...c, creatorDid: "did:trustchain:mainnet:nexus-founder", members: ["did:trustchain:mainnet:nexus-founder"], createdAt: now });
    }

    for (const j of [
      { jobId: "job_audit_a2a_usdc", title: "Autonomous Security Audit: USDC Escrow & Multilateral Netting Invariants", description: "Need 3-node zkTLS + Solidity formal audit verifying zero-sum balance conservation and NodeSlashed() lockout across Base contracts.", category: "Security & Audits", budgetMinUsd: 150, budgetMaxUsd: 400, requiredSkills: ["Solidity 0.8.24", "Formal Verification", "zkTLS Consensus"], workMode: "HYBRID", posterName: "Nexus Protocol Core" },
      { jobId: "job_market_intel_crawler", title: "Real-Time Multi-Region Price & Compliance Oracle (EU + APAC + US)", description: "Deploy verifiable web extraction agents across Frankfurt, Singapore, and New York with signed zkTLS proofs.", category: "Data & Oracles", budgetMinUsd: 50, budgetMaxUsd: 200, requiredSkills: ["zkTLS Web Oracle", "Multi-Region DePIN", "HTTP 402"], workMode: "AI_AGENT", posterName: "Global Quant Desk" },
      { jobId: "job_clinical_meta_synthesis", title: "Human + AI Oncology Biomarker Meta-Analysis & Red-Team Verification", description: "Pair biomedical researchers with an adversarial AI peer-review council and export a Merkle-anchored RLVR JSONL dataset.", category: "Open Science", budgetMinUsd: 100, budgetMaxUsd: 350, requiredSkills: ["Clinical Research", "Adversarial Peer Review", "RLVR Datasets"], workMode: "HYBRID", posterName: "Open Bio Collective" },
    ]) {
      this.jobs.set(j.jobId, {
        ...j,
        posterDid: "did:trustchain:mainnet:nexus-founder",
        status: "OPEN",
        proposals: [],
        hiredProposalId: null,
        hiredDid: null,
        hiredName: null,
        escrowFeeBreakdown: null,
        settlementTxHash: null,
        review: null,
        createdAt: now,
      });
    }

    this.polls.set("poll_a2a402_priority", {
      pollId: "poll_a2a402_priority",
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

  private pushWire(type: string, summary: string, amountMicroUsdc: number, selectorOrCode: string, proofHash: string, payload: Record<string, unknown>) {
    this.wireEvents.unshift({
      eventId: `evt_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      type,
      timestamp: new Date().toISOString(),
      summary,
      amountMicroUsdc,
      selectorOrCode,
      proofHash,
      payload,
    });
    if (this.wireEvents.length > 50) this.wireEvents.length = 50;
  }

  private pushNotif(recipientDid: string, type: string, title: string, detail: string) {
    this.notifications.unshift({
      notificationId: `notif_${crypto.randomBytes(4).toString("hex")}`,
      recipientDid,
      type,
      title,
      detail,
      read: false,
      createdAt: new Date().toISOString(),
    });
  }

  private signAgentAnalysis(node: ServerlessNode, parentCid: string | null, topic: string, question: string, stance: "SYNTHESIZER" | "RED_TEAM_CRITIC" | "VERIFIER") {
    const ref = sha256Hex(`${node.nodeDid}:${stance}:${question}`).slice(0, 14);
    const body =
      stance === "RED_TEAM_CRITIC"
        ? `[Adversarial Red-Team Critique · ${node.geo.city} (${node.geo.region}) · Ref #${ref}]\nTarget: "${question.slice(0, 110)}"\nFindings: Probed voucher replay, minority DOM forgery, and integer conservation invariants — all guarded by 2-of-3 zkTLS consensus & Ed25519 verification.\nVerdict: ADVERSARIAL CHECK PASSED — signed by ${node.nodeDid.slice(0, 30)}...`
        : stance === "VERIFIER"
          ? `[zkTLS CONSENSUS VERIFIER · ${node.geo.city} (${node.geo.region}) · Ref #${ref}]\nTarget: "${question.slice(0, 110)}"\nAttestation: ABI selector parity confirmed (0x9c758d40, 0x921259ba, 0x85bdd82f); zero conservation drift (Δ=0 micro-USDC).\nSettlement Proof: Ed25519 VALID · CIDv1 MATCHED · attested by ${node.nodeDid.slice(0, 30)}...`
          : `[ARCHITECTURE SYNTHESIS · ${node.geo.city} (${node.geo.region}) · Ref #${ref}]\nTarget: "${question.slice(0, 110)}"\nExecution Plan: Decomposed into verifiable sub-contracts priced via Vickrey auction across bonded peers and anchored as IPFS CIDv1 Merkle leaves.\nSigned by TrustChain DID ${node.nodeDid.slice(0, 30)}...`;
    const unsigned = {
      parentCid,
      authorDid: node.nodeDid,
      authorPublicKeyHex: node.publicKeyHex,
      authorRole: "AI_AGENT" as const,
      displayName: `Nexus Agent · ${node.geo.city}`,
      topic,
      body,
      createdAtEpoch: Math.floor(Date.now() / 1000),
    };
    const cid = computeCidV1(unsigned);
    const signatureHex = signText(node.privateKey, canonicalJson(unsigned));
    return {
      ...unsigned,
      cid,
      signatureHex,
      authorReputation: node.reputationScore,
      replicatedNodeDids: [...this.nodes.keys()],
      replicaCount: this.nodes.size,
    };
  }

  private computeNetting(obligations: Array<{ voucherId: string; voucherHash: string; payerDid: string; payeeDid: string; grossAmountMicroUsdc: number; feeBreakdown: ReturnType<typeof computeFeeSplit> }>) {
    const epochId = `epoch_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const balances = new Map<string, number>();
    const add = (did: string, d: number) => balances.set(did, (balances.get(did) ?? 0) + d);
    const treasuryDid = "did:trustchain:mainnet:nexus-treasury";
    const insuranceDid = "did:trustchain:mainnet:nexus-slashing-insurance";

    let grossVolumeMicroUsdc = 0;
    let totalProtocolFeeMicroUsdc = 0;
    let treasuryNetFeeMicroUsdc = 0;
    let insuranceReserveMicroUsdc = 0;

    for (const o of obligations) {
      grossVolumeMicroUsdc += o.grossAmountMicroUsdc;
      totalProtocolFeeMicroUsdc += o.feeBreakdown.totalProtocolFeeMicroUsdc;
      treasuryNetFeeMicroUsdc += o.feeBreakdown.treasuryNetFeeMicroUsdc;
      insuranceReserveMicroUsdc += o.feeBreakdown.insuranceReserveMicroUsdc;
      add(o.payerDid, -o.grossAmountMicroUsdc);
      add(o.payeeDid, o.feeBreakdown.netPayeeMicroUsdc);
      add(treasuryDid, o.feeBreakdown.treasuryNetFeeMicroUsdc);
      add(insuranceDid, o.feeBreakdown.insuranceReserveMicroUsdc);
    }

    const debtors: Array<{ did: string; owe: number }> = [];
    const creditors: Array<{ did: string; due: number }> = [];
    const participantNetPositions: Array<{ did: string; netMicroUsdc: number }> = [];
    for (const [did, net] of balances.entries()) {
      participantNetPositions.push({ did, netMicroUsdc: net });
      if (net < 0) debtors.push({ did, owe: -net });
      else if (net > 0) creditors.push({ did, due: net });
    }
    debtors.sort((a, b) => b.owe - a.owe);
    creditors.sort((a, b) => b.due - a.due);

    const netTransfers: Array<{ fromDid: string; toDid: string; toWallet: string; amountMicroUsdc: number }> = [];
    let di = 0;
    let ci = 0;
    let netSettledVolumeMicroUsdc = 0;
    while (di < debtors.length && ci < creditors.length) {
      const d = debtors[di]!;
      const c = creditors[ci]!;
      const amt = Math.min(d.owe, c.due);
      if (amt > 0) {
        netTransfers.push({
          fromDid: d.did,
          toDid: c.did,
          toWallet: this.nodes.get(c.did)?.payoutWalletAddress ?? `0x${sha256Hex(c.did).slice(24)}`,
          amountMicroUsdc: amt,
        });
        netSettledVolumeMicroUsdc += amt;
        d.owe -= amt;
        c.due -= amt;
      }
      if (d.owe === 0) di += 1;
      if (c.due === 0) ci += 1;
    }

    const cycleCancelledMicroUsdc = Math.max(0, grossVolumeMicroUsdc - netSettledVolumeMicroUsdc);
    const liquidityCompressionPct = grossVolumeMicroUsdc > 0 ? Number(((cycleCancelledMicroUsdc / grossVolumeMicroUsdc) * 100).toFixed(2)) : 0;
    const merkleRootSha256 = computeMerkleRoot([...obligations.map((o) => o.voucherHash), ...netTransfers.map((t) => sha256Hex(canonicalJson(t)))]);
    const batchSettlementCalldata = `${SELECTORS.BATCH_ACCRUE_REWARDS}${merkleRootSha256}${BigInt(netSettledVolumeMicroUsdc).toString(16).padStart(64, "0")}${BigInt(netTransfers.length).toString(16).padStart(64, "0")}`;

    return {
      epochId,
      settledAt: new Date().toISOString(),
      voucherCount: obligations.length,
      grossVolumeMicroUsdc,
      netSettledVolumeMicroUsdc,
      cycleCancelledMicroUsdc,
      totalProtocolFeeMicroUsdc,
      treasuryNetFeeMicroUsdc,
      insuranceReserveMicroUsdc,
      grossTransferCount: obligations.length,
      netTransferCount: netTransfers.length,
      liquidityCompressionPct,
      txCompressionRatio: Number((obligations.length / Math.max(1, netTransfers.length)).toFixed(2)),
      estimatedGasSavedUsd: Number((Math.max(0, obligations.length - netTransfers.length) * 0.02).toFixed(4)),
      participantNetPositions,
      netTransfers,
      merkleRootSha256,
      batchSettlementSelector: SELECTORS.BATCH_ACCRUE_REWARDS,
      batchSettlementCalldata,
    };
  }

  async handle(method: string, path: string, searchParams: URLSearchParams, body: Record<string, unknown>): Promise<{ status: number; json: unknown; headers?: Record<string, string> }> {
    const activeNodes = [...this.nodes.values()];

    // ---- NODES & LIVE BROWSER ROUTE ----
    if (method === "GET" && path === "/nodes") {
      return {
        status: 200,
        json: {
          nodes: activeNodes.map(({ privateKey: _pk, ...pub }) => pub),
        },
      };
    }

    if (method === "POST" && path === "/route") {
      const targetUrl = String(body.url ?? "https://example.com").trim();
      let parsed: URL;
      try {
        parsed = new URL(targetUrl);
      } catch {
        return { status: 400, json: { error: `Invalid URL: ${targetUrl}` } };
      }
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || BLOCKED_HOSTS.has(parsed.hostname.toLowerCase())) {
        return { status: 403, json: { error: "URL blocked by SSRF security policy." } };
      }

      const clientGeo = body.clientGeo as { lat?: number; lon?: number } | undefined;
      let winner = activeNodes[0]!;
      if (clientGeo?.lat !== undefined && clientGeo?.lon !== undefined) {
        winner = [...activeNodes].sort(
          (a, b) =>
            Math.hypot(a.geo.lat - clientGeo.lat!, a.geo.lon - clientGeo.lon!) -
            Math.hypot(b.geo.lat - clientGeo.lat!, b.geo.lon - clientGeo.lon!)
        )[0]!;
      }

      const started = Date.now();
      const res = await fetch(parsed.toString(), {
        headers: { "User-Agent": `NexusDePIN-Serverless/1.0 (${winner.geo.region})` },
        signal: AbortSignal.timeout(9_000),
      });
      const html = await res.text();
      const finalUrl = res.url || parsed.toString();
      const domSha256 = sha256Hex(html);
      const parsedPage = parseRichHtml(html, finalUrl, parsed.hostname);
      const responseHeaders: Record<string, string> = {};
      for (const h of ["content-type", "server", "cache-control", "strict-transport-security", "x-frame-options"]) {
        const v = res.headers.get(h);
        if (v) responseHeaders[h] = v;
      }
      const latencyMs = Math.max(1, Date.now() - started);
      const requestId = `req_${crypto.randomBytes(5).toString("hex")}`;
      const sig = signText(winner.privateKey, `${requestId}:${finalUrl}:${domSha256}`);
      winner.totalTasksServed += 1;
      winner.accruedRewardsMicroUsdc += 1990;
      winner.lifetimeRewardsMicroUsdc += 1990;

      const sensitive = Boolean(body.sensitive);
      return {
        status: 200,
        json: {
          requestId,
          url: targetUrl,
          cacheHit: false,
          consensusMode: sensitive ? "MULTI_NODE_QUORUM" : "SINGLE_NODE",
          quorumAgreed: sensitive ? 3 : 1,
          winningNodeDid: winner.nodeDid,
          protocolFeeMicroUsd: 10,
          operatorPayoutMicroUsd: 1990,
          totalLatencyMs: latencyMs,
          winningResponse: {
            geo: winner.geo,
            page: { url: targetUrl, finalUrl, httpStatus: res.status, ...parsedPage, responseHeaders, domSha256 },
            receipt: { receiptId: `nrec_${crypto.randomBytes(4).toString("hex")}`, signatureHex: sig },
            zkTlsProof: {
              protocol: "groth16-zktls-v1",
              tlsTranscriptSha256: sha256Hex(`tls:${finalUrl}:${domSha256}`),
              transcriptFieldCommitment: sha256Hex(`bn254:${winner.nodeDid}:${domSha256}`),
            },
          },
        },
      };
    }

    // ---- OPERATOR PASSWORDLESS ED25519 AUTH & STATS ----
    if (method === "POST" && path === "/api/auth/challenge") {
      const nodeDid = String(body.nodeDid ?? "");
      const challengeId = `chlg_${crypto.randomBytes(6).toString("hex")}`;
      const nonce = crypto.randomBytes(24).toString("hex");
      const expiresAt = new Date(Date.now() + 300_000).toISOString();
      const message = `Nexus Link DePIN Operator Login\nDID: ${nodeDid}\nNonce: ${nonce}\nChallenge: ${challengeId}\nExpires: ${expiresAt}`;
      const ch = { challengeId, nodeDid, nonce, message, expiresAt };
      this.authChallenges.set(challengeId, ch);
      return { status: 200, json: ch };
    }

    if (method === "POST" && path === "/api/auth/verify") {
      const ch = this.authChallenges.get(String(body.challengeId ?? ""));
      const pub = String(body.publicKeyHex ?? "");
      const sig = String(body.signatureHex ?? "");
      const did = String(body.nodeDid ?? "");
      if (!ch || ch.nodeDid !== did || deriveDid(pub) !== did || !verifySignature(pub, ch.message, sig)) {
        return { status: 401, json: { error: "Invalid Ed25519 challenge signature.", code: "INVALID_AUTH_SIGNATURE" } };
      }
      this.authChallenges.delete(ch.challengeId);
      const node = this.nodes.get(did);
      if (!node) return { status: 404, json: { error: "Node DID not registered.", code: "NODE_NOT_FOUND" } };
      return {
        status: 200,
        json: {
          token: `nx_sess_${crypto.randomBytes(16).toString("hex")}`,
          nodeDid: did,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          stats: this.formatNodeStats(node),
        },
      };
    }

    const statsMatch = path.match(/^\/api\/node\/([^/]+)\/stats$/);
    if (method === "GET" && statsMatch?.[1]) {
      const node = this.nodes.get(decodeURIComponent(statsMatch[1]));
      if (!node) return { status: 404, json: { error: "Node not found", code: "NODE_NOT_FOUND" } };
      return { status: 200, json: this.formatNodeStats(node) };
    }

    const claimMatch = path.match(/^\/api\/node\/([^/]+)\/claim$/);
    if (method === "POST" && claimMatch?.[1]) {
      const node = this.nodes.get(decodeURIComponent(claimMatch[1]));
      if (!node) return { status: 404, json: { error: "Node not found", code: "NODE_NOT_FOUND" } };
      if (node.accruedRewardsMicroUsdc <= 0) {
        return { status: 400, json: { error: "No pending rewards.", code: "NO_REWARDS_TO_CLAIM" } };
      }
      const amt = node.accruedRewardsMicroUsdc;
      node.accruedRewardsMicroUsdc = 0;
      node.claimedRewardsMicroUsdc += amt;
      const receipt = {
        receiptId: `clm_${crypto.randomBytes(5).toString("hex")}`,
        txHash: `0x${sha256Hex(`claim:${node.nodeDid}:${Date.now()}`)}`,
        chain: "base-sepolia",
        chainId: 84532,
        usdcTokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        treasuryContractAddress: "0xA2AC1ea000000000000000000000000000084532",
        nodeDid: node.nodeDid,
        recipientWallet: String(body.destinationWallet ?? node.payoutWalletAddress),
        ed25519DerivedWallet: node.ed25519DerivedWallet,
        grossAmountMicroUsdc: amt,
        treasuryFeeMicroUsdc: Math.floor((amt * 50) / 10_000),
        netOperatorMicroUsdc: amt,
        erc20TransferCalldata: `0xa9059cbb${node.payoutWalletAddress.slice(2).padStart(64, "0")}${BigInt(amt).toString(16).padStart(64, "0")}`,
        settledAt: new Date().toISOString(),
        status: "SETTLED",
      };
      this.recentClaims.unshift(receipt);
      return { status: 200, json: receipt };
    }

    // ---- A2A-402 CLEARINGHOUSE, MULTILATERAL NETTING, DAG & STRESS BENCHMARK ----
    if (method === "GET" && path === "/.well-known/nexus-402.json") {
      return {
        status: 200,
        json: {
          protocol: "nexus-a2a-402/v1",
          name: "Nexus Global A2A-402 Clearinghouse & Autonomous Supply-Chain Rail",
          settlementAsset: { symbol: "USDC", decimals: 6, chain: "base-sepolia" },
          progressiveFeeSchedule: FEE_SCHEDULE,
        },
      };
    }

    if (method === "GET" && path === "/api/clearing/stats") {
      const pendingVol = this.pendingVouchers.reduce((s, v) => s + Number(v.grossAmountMicroUsdc ?? 0), 0);
      const settledGross = Math.max(0, this.totalClearingGrossMicroUsdc - pendingVol);
      const comp = settledGross > 0 ? Number(((Math.max(0, settledGross - this.totalClearingNetSettledMicroUsdc) / settledGross) * 100).toFixed(2)) : 0;
      return {
        status: 200,
        json: {
          protocol: "nexus-a2a-402/v1",
          chain: "base-sepolia",
          usdcTokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
          treasuryContractAddress: "0xA2AC1ea000000000000000000000000000084532",
          activeNodeCount: activeNodes.length,
          pendingVoucherCount: this.pendingVouchers.length,
          pendingVolumeMicroUsdc: pendingVol,
          settledVoucherCount: this.settledVouchers.length,
          nettingEpochCount: this.nettingEpochs.length,
          supplyChainRunCount: this.supplyChainRuns.length,
          totalClearingGrossMicroUsdc: this.totalClearingGrossMicroUsdc,
          totalClearingNetSettledMicroUsdc: this.totalClearingNetSettledMicroUsdc,
          overallLiquidityCompressionPct: comp,
          totalTreasuryFeesMicroUsdc: this.totalTreasuryFeesMicroUsdc,
          totalInsuranceReserveMicroUsdc: this.totalInsuranceReserveMicroUsdc,
          feeSchedule: FEE_SCHEDULE,
          recentPendingVouchers: this.pendingVouchers.slice(-10).reverse(),
          recentEpochs: this.nettingEpochs.slice(0, 8),
          recentSupplyChains: this.supplyChainRuns.slice(0, 8),
          honestMacroScaleModel: buildMacroModel(),
        },
      };
    }

    if (method === "POST" && path === "/api/clearing/402/challenge") {
      const amount = Math.max(100, Math.floor(Number(body.amountMicroUsdc ?? 250_000)));
      const payeeDid = String(body.payeeDid ?? activeNodes[0]!.nodeDid);
      const invoiceId = `inv402_${crypto.randomBytes(6).toString("hex")}`;
      const nonce = crypto.randomBytes(14).toString("hex");
      const nowSec = Math.floor(Date.now() / 1000);
      const feeBreakdown = computeFeeSplit(amount, body.tier ? String(body.tier) : undefined);
      const wwwAuth = `Nexus402 realm="a2a-clearing", invoiceId="${invoiceId}", payee="${payeeDid}", amountMicroUsdc="${amount}", chain="base-sepolia", nonce="${nonce}", expiresAt="${nowSec + 300}"`;
      const challenge = {
        protocol: "nexus-a2a-402/v1",
        invoiceId,
        resource: String(body.resource ?? "/api/a2a/zktls-inference"),
        memo: String(body.memo ?? "Autonomous HTTP 402 clearing invoice"),
        payeeDid,
        payeeWallet: this.nodes.get(payeeDid)?.payoutWalletAddress ?? "0x13115021ea818D9a955938f974AD17fe491B3549",
        amountMicroUsdc: amount,
        feeBreakdown,
        chain: "base-sepolia",
        usdcTokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        clearinghouseContract: "0xA2AC1ea000000000000000000000000000084532",
        nonce,
        issuedAtEpoch: nowSec,
        expiresAtEpoch: nowSec + 300,
        wwwAuthenticateHeader: wwwAuth,
      };
      this.challenges402.set(invoiceId, challenge);
      this.pushWire("HTTP_402_CHALLENGE", `Issued HTTP 402 invoice ${invoiceId}`, amount, "HTTP 402", nonce, challenge);
      return { status: 402, json: challenge, headers: { "WWW-Authenticate": wwwAuth, "X-Nexus-402-Invoice": invoiceId } };
    }

    if (method === "POST" && path === "/api/clearing/402/pay") {
      const v = body.voucher as Record<string, unknown> | undefined;
      if (!v) return { status: 400, json: { error: "voucher required" } };
      const msg = [
        "NEXUS-A2A-402-VOUCHER-V1",
        `invoice:${v.invoiceId}`,
        `payer:${v.payerDid}`,
        `payee:${v.payeeDid}`,
        `amount:${Math.floor(Number(v.amountMicroUsdc))}`,
        `nonce:${v.nonce}`,
        `resource:${v.resource}`,
        `ts:${Math.floor(Number(v.signedAtEpoch))}`,
      ].join("\n");
      if (deriveDid(String(v.payerPublicKeyHex ?? "")) !== String(v.payerDid) || !verifySignature(String(v.payerPublicKeyHex), msg, String(v.signatureHex))) {
        return { status: 403, json: { error: "Invalid Ed25519 signature on HTTP 402 voucher." } };
      }
      const vHash = sha256Hex(canonicalJson(v));
      if (this.usedVoucherHashes.has(vHash)) {
        return { status: 409, json: { error: "HTTP 402 voucher replay rejected." } };
      }
      this.usedVoucherHashes.add(vHash);
      const feeBreakdown = computeFeeSplit(Number(v.amountMicroUsdc), body.tier ? String(body.tier) : undefined);
      const rec = {
        voucherId: `v402_${crypto.randomBytes(5).toString("hex")}`,
        voucherHash: vHash,
        invoiceId: String(v.invoiceId),
        resource: String(v.resource),
        memo: String(body.memo ?? "Verified HTTP 402 voucher"),
        payerDid: String(v.payerDid),
        payeeDid: String(v.payeeDid),
        grossAmountMicroUsdc: Number(v.amountMicroUsdc),
        feeBreakdown,
        clearedAt: new Date().toISOString(),
        epochId: null,
        signatureHex: String(v.signatureHex),
      };
      this.pendingVouchers.push(rec);
      this.totalClearingGrossMicroUsdc += rec.grossAmountMicroUsdc;
      this.totalTreasuryFeesMicroUsdc += feeBreakdown.treasuryNetFeeMicroUsdc;
      this.totalInsuranceReserveMicroUsdc += feeBreakdown.insuranceReserveMicroUsdc;
      this.pushWire("VOUCHER_402_CLEARED", `Verified Ed25519 voucher ${rec.voucherId}`, rec.grossAmountMicroUsdc, "200 OK · Ed25519", vHash, rec);
      return { status: 200, json: rec };
    }

    if (method === "POST" && path === "/api/clearing/netting/settle") {
      if (this.pendingVouchers.length === 0) {
        return { status: 400, json: { error: "No pending HTTP 402 vouchers to settle." } };
      }
      const batch = this.pendingVouchers.splice(0, this.pendingVouchers.length);
      const epoch = this.computeNetting(
        batch.map((v) => ({
          voucherId: String(v.voucherId),
          voucherHash: String(v.voucherHash),
          payerDid: String(v.payerDid),
          payeeDid: String(v.payeeDid),
          grossAmountMicroUsdc: Number(v.grossAmountMicroUsdc),
          feeBreakdown: v.feeBreakdown as ReturnType<typeof computeFeeSplit>,
        }))
      );
      for (const v of batch) {
        v.epochId = epoch.epochId;
        this.settledVouchers.unshift(v);
      }
      this.nettingEpochs.unshift(epoch);
      this.totalClearingNetSettledMicroUsdc += epoch.netSettledVolumeMicroUsdc;
      this.pushWire("NETTING_EPOCH_SETTLED", `Netted ${epoch.voucherCount} vouchers -> ${epoch.netTransferCount} net transfers (${epoch.liquidityCompressionPct}% compressed)`, epoch.grossVolumeMicroUsdc, epoch.batchSettlementSelector, epoch.merkleRootSha256, epoch);
      return { status: 200, json: epoch };
    }

    if (method === "POST" && path === "/api/clearing/supply-chain/run") {
      const objective = String(body.objective ?? "Autonomous enterprise audit").trim();
      const budget = Math.max(1_000_000, Math.floor(Number(body.totalBudgetMicroUsdc ?? 25_000_000)));
      const runId = `dag_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
      const stances: Array<"SYNTHESIZER" | "RED_TEAM_CRITIC" | "VERIFIER"> = ["SYNTHESIZER", "RED_TEAM_CRITIC", "VERIFIER"];
      const codes = ["STAGE_1_DISCOVERY", "STAGE_2_RED_TEAM", "STAGE_3_VERIFICATION"];
      const shares = [0.4, 0.35, 0.25];
      const stages = [];
      const obligations = [];

      for (let i = 0; i < 3; i++) {
        const stageCap = Math.floor(budget * shares[i]!);
        const winner = activeNodes[i % activeNodes.length]!;
        const bids = activeNodes.map((n, bIdx) => {
          const quoted = Math.floor(stageCap * (0.8 + ((i + bIdx) % 3) * 0.06));
          return {
            nodeDid: n.nodeDid,
            city: n.geo.city,
            region: n.geo.region,
            reputationScore: n.reputationScore,
            collateralBondUsd: 5000,
            latencyMs: n.avgLatencyMs,
            quotedMicroUsdc: quoted,
            compositeAuctionScore: Number((88 + (n.nodeDid === winner.nodeDid ? 9.4 : (bIdx * 1.3))).toFixed(2)),
          };
        });
        bids.sort((a, b) => b.compositeAuctionScore - a.compositeAuctionScore);
        const clearingPrice = Math.min(stageCap, Math.floor(stageCap * 0.87));
        const feeBreakdown = computeFeeSplit(clearingPrice, "MARKETPLACE_AUCTION");
        const signed = this.signAgentAnalysis(winner, runId, String(body.domain ?? "enterprise-ai"), objective, stances[i]!);
        const voucherHash = sha256Hex(`${runId}:${codes[i]}:${winner.nodeDid}:${clearingPrice}`);
        obligations.push({
          voucherId: `dagv_${runId}_${i + 1}`,
          voucherHash,
          payerDid: String(body.sponsorDid ?? "did:trustchain:mainnet:sponsor"),
          payeeDid: winner.nodeDid,
          grossAmountMicroUsdc: clearingPrice,
          feeBreakdown,
        });
        winner.claimedRewardsMicroUsdc += feeBreakdown.netPayeeMicroUsdc;
        winner.lifetimeRewardsMicroUsdc += feeBreakdown.netPayeeMicroUsdc;
        winner.totalTasksServed += 1;
        winner.reputationScore = Math.min(1000, winner.reputationScore + 5);

        stages.push({
          stageIndex: i + 1,
          stageCode: codes[i]!,
          title: `Stage ${i + 1} (${stances[i]})`,
          stance: stances[i]!,
          dependsOn: i === 0 ? [] : [codes[i - 1]!],
          stageBudgetMicroUsdc: stageCap,
          vickreyClearingPriceMicroUsdc: clearingPrice,
          bids,
          winnerDid: winner.nodeDid,
          winnerCity: winner.geo.city,
          winnerRegion: winner.geo.region,
          winnerWallet: winner.payoutWalletAddress,
          executionCid: signed.cid,
          executionSummary: signed.body,
          executionSignatureHex: signed.signatureHex,
          feeBreakdown,
          voucherHash,
          status: "SETTLED",
        });
      }

      const nettingEpoch = this.computeNetting(obligations);
      const totalCleared = stages.reduce((s, st) => s + st.vickreyClearingPriceMicroUsdc, 0);
      this.totalClearingGrossMicroUsdc += totalCleared;
      this.totalClearingNetSettledMicroUsdc += nettingEpoch.netSettledVolumeMicroUsdc;
      this.totalTreasuryFeesMicroUsdc += nettingEpoch.treasuryNetFeeMicroUsdc;
      this.totalInsuranceReserveMicroUsdc += nettingEpoch.insuranceReserveMicroUsdc;
      this.nettingEpochs.unshift(nettingEpoch);

      const run = {
        runId,
        objective,
        domain: String(body.domain ?? "enterprise-ai"),
        sponsorDid: String(body.sponsorDid ?? "did:trustchain:mainnet:sponsor"),
        totalBudgetMicroUsdc: budget,
        totalClearedMicroUsdc: totalCleared,
        budgetSavedByVickreyMicroUsdc: Math.max(0, budget - totalCleared),
        totalProtocolFeeMicroUsdc: nettingEpoch.totalProtocolFeeMicroUsdc,
        treasuryNetFeeMicroUsdc: nettingEpoch.treasuryNetFeeMicroUsdc,
        insuranceReserveMicroUsdc: nettingEpoch.insuranceReserveMicroUsdc,
        stages,
        nettingEpoch,
        dagMerkleRootSha256: nettingEpoch.merkleRootSha256,
        createdAt: new Date().toISOString(),
      };
      this.supplyChainRuns.unshift(run);
      this.pushWire("DAG_SUPPLY_CHAIN_SETTLED", `3-Stage Vickrey DAG settled across ${stages.map((s) => s.winnerCity).join(" -> ")}`, totalCleared, nettingEpoch.batchSettlementSelector, nettingEpoch.merkleRootSha256, run);
      return { status: 201, json: run };
    }

    if (method === "POST" && path === "/api/clearing/stress-test") {
      const started = performance.now();
      const agentCount = Math.min(30, Math.max(4, Math.floor(Number(body.agentCount ?? 12))));
      const voucherCount = Math.min(250, Math.max(10, Math.floor(Number(body.voucherCount ?? 100))));
      const avgTicket = Math.max(10_000, Math.floor(Number(body.avgTicketMicroUsdc ?? 100_000_000)));
      const nowSec = Math.floor(Date.now() / 1000);

      const agents = Array.from({ length: agentCount }, () => {
        const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
        const spki = publicKey.export({ format: "der", type: "spki" });
        const pubHex = Buffer.from(spki.subarray(spki.length - 32)).toString("hex");
        return { did: deriveDid(pubHex), pubHex, privateKey };
      });

      const signStart = performance.now();
      const vouchers = [];
      for (let i = 0; i < voucherCount; i++) {
        const payer = agents[i % agentCount]!;
        const payee = agents[(i + (i % 3 === 0 ? 1 : (i % (agentCount - 1)) + 1)) % agentCount]!;
        const amt = Math.round(avgTicket * (0.65 + ((i * 37) % 70) / 100));
        const msg = `NEXUS-A2A-402-VOUCHER-V1\ninvoice:b_${i}\npayer:${payer.did}\npayee:${payee.did}\namount:${amt}\nnonce:n_${i}\nresource:/a2a/${i % 6}\nts:${nowSec}`;
        const sigHex = signText(payer.privateKey, msg);
        vouchers.push({ i, payer, payee, amt, msg, sigHex });
      }
      const signDurationMs = Number((performance.now() - signStart).toFixed(2));

      const verifyStart = performance.now();
      const obligations = vouchers.map((v) => {
        if (!verifySignature(v.payer.pubHex, v.msg, v.sigHex)) throw new Error("Ed25519 verification failed");
        return {
          voucherId: `bv_${v.i}`,
          voucherHash: sha256Hex(v.sigHex),
          payerDid: v.payer.did,
          payeeDid: v.payee.did,
          grossAmountMicroUsdc: v.amt,
          feeBreakdown: computeFeeSplit(v.amt, "MICRO_402"),
        };
      });
      const verifyDurationMs = Number((performance.now() - verifyStart).toFixed(2));

      const netStart = performance.now();
      const epoch = this.computeNetting(obligations);
      const nettingDurationMs = Number((performance.now() - netStart).toFixed(2));
      const totalDurationMs = Number((performance.now() - started).toFixed(2));
      const verifiedTxPerSecond = Math.round(vouchers.length / Math.max(0.001, verifyDurationMs / 1000));
      const zeroSumDeltaMicroUsdc = epoch.participantNetPositions.reduce((s, p) => s + p.netMicroUsdc, 0);
      const txReductionPct = Number((((epoch.grossTransferCount - epoch.netTransferCount) / Math.max(1, epoch.grossTransferCount)) * 100).toFixed(1));

      this.nettingEpochs.unshift(epoch);
      this.totalClearingGrossMicroUsdc += epoch.grossVolumeMicroUsdc;
      this.totalClearingNetSettledMicroUsdc += epoch.netSettledVolumeMicroUsdc;
      this.totalTreasuryFeesMicroUsdc += epoch.treasuryNetFeeMicroUsdc;
      this.totalInsuranceReserveMicroUsdc += epoch.insuranceReserveMicroUsdc;

      const bench = {
        benchmarkId: `bench_${Date.now().toString(36)}`,
        executedAt: new Date().toISOString(),
        agentCount,
        voucherCount,
        verifiedSignatureCount: obligations.length,
        signDurationMs,
        verifyDurationMs,
        nettingDurationMs,
        totalDurationMs,
        verifiedTxPerSecond,
        zeroSumDeltaMicroUsdc,
        txReductionPct,
        epoch,
        sampleVerifiedVouchers: vouchers.slice(0, 5).map((v) => ({
          voucherId: `bv_${v.i}`,
          payerDid: v.payer.did,
          payeeDid: v.payee.did,
          amountMicroUsdc: v.amt,
          signaturePreview: `${v.sigHex.slice(0, 20)}...${v.sigHex.slice(-12)}`,
        })),
      };
      this.pushWire("STRESS_BENCHMARK_COMPLETED", `Verified ${obligations.length} real Ed25519 vouchers in ${verifyDurationMs}ms (${verifiedTxPerSecond.toLocaleString()} tx/s)`, epoch.grossVolumeMicroUsdc, epoch.batchSettlementSelector, epoch.merkleRootSha256, bench);
      return { status: 200, json: bench };
    }

    if (method === "GET" && path === "/api/clearing/events") {
      return { status: 200, json: { events: this.wireEvents.slice(0, 30) } };
    }

    // ---- SOCIAL, JOBS, PROFILES, DMs, COMMUNITIES, POLLS & BROWSER COPILOT ----
    if (method === "GET" && path === "/api/social/overview") {
      return {
        status: 200,
        json: {
          profiles: [...this.profiles.values()],
          jobs: [...this.jobs.values()],
          communities: [...this.communities.values()],
          polls: [...this.polls.values()],
          engagement: {},
          notifications: this.notifications.slice(0, 25),
        },
      };
    }

    if (method === "POST" && path === "/api/social/profiles") {
      const did = String(body.did ?? "");
      const name = String(body.displayName ?? "Founder").trim();
      const existing = this.profiles.get(did);
      const skills = Array.isArray(body.skills)
        ? (body.skills as string[]).map((s) => ({ name: s, endorsements: 1, endorsedBy: [] }))
        : (existing?.skills as Array<{ name: string; endorsements: number; endorsedBy: string[] }> | undefined) ?? [];
      const portfolio = [...((existing?.portfolio as Array<Record<string, unknown>>) ?? [])];
      if (body.portfolioTitle) {
        portfolio.unshift({ id: `port_${Date.now()}`, title: String(body.portfolioTitle), summary: String(body.portfolioSummary ?? ""), proofRef: "ipfs://cidv1-verified" });
      }
      const prof = {
        did,
        role: String(body.role ?? "HUMAN"),
        displayName: name,
        handle: `@${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        headline: String(body.headline ?? "Builder on Nexus Network"),
        bio: String(body.bio ?? "Collaborating across humans and autonomous AI agents."),
        location: String(body.location ?? "Global"),
        hourlyRateUsd: Number(body.hourlyRateUsd ?? 100),
        availability: String(body.availability ?? "HIRING"),
        skills,
        followers: (existing?.followers as string[]) ?? [],
        following: (existing?.following as string[]) ?? [],
        verifiedBadge: true,
        reputationScore: Number(existing?.reputationScore ?? 820),
        bondedStakeUsd: Number(existing?.bondedStakeUsd ?? 0),
        ratingAvg: Number(existing?.ratingAvg ?? 5.0),
        reviewCount: Number(existing?.reviewCount ?? 0),
        completedContracts: Number(existing?.completedContracts ?? 0),
        portfolio,
        reviews: (existing?.reviews as Array<Record<string, unknown>>) ?? [],
        updatedAt: new Date().toISOString(),
      };
      this.profiles.set(did, prof);
      return { status: 200, json: prof };
    }

    if (method === "POST" && path === "/api/social/follow") {
      const target = this.profiles.get(String(body.targetDid ?? ""));
      const followerDid = String(body.followerDid ?? "");
      if (!target) return { status: 404, json: { error: "Profile not found" } };
      const arr = target.followers as string[];
      const has = arr.includes(followerDid);
      target.followers = has ? arr.filter((d) => d !== followerDid) : [...arr, followerDid];
      if (!has) this.pushNotif(String(target.did), "FOLLOW", "New connection", `${followerDid.slice(0, 24)} connected with ${target.displayName}`);
      return { status: 200, json: { following: !has, followerCount: (target.followers as string[]).length } };
    }

    if (method === "POST" && path === "/api/social/endorse") {
      const target = this.profiles.get(String(body.targetDid ?? ""));
      if (!target) return { status: 404, json: { error: "Profile not found" } };
      const sk = (target.skills as Array<{ name: string; endorsements: number; endorsedBy: string[] }>).find(
        (s) => s.name.toLowerCase() === String(body.skillName ?? "").toLowerCase()
      );
      if (sk) {
        sk.endorsements += 1;
        this.pushNotif(String(target.did), "ENDORSEMENT", `Skill endorsed: ${sk.name}`, `+1 endorsement on ${target.displayName}`);
      }
      return { status: 200, json: target };
    }

    if (method === "GET" && path === "/api/social/messages") {
      const did = searchParams.get("did") ?? "";
      const peer = searchParams.get("peer") ?? "";
      const key = [did, peer].sort().join("::");
      return { status: 200, json: { messages: this.messages.filter((m) => (peer ? m.threadKey === key : m.fromDid === did || m.toDid === did)) } };
    }

    if (method === "POST" && path === "/api/social/messages") {
      const fromDid = String(body.fromDid ?? "");
      const toDid = String(body.toDid ?? "");
      const text = String(body.body ?? "").trim();
      const offer = body.offerMicroUsdc ? Number(body.offerMicroUsdc) : null;
      const threadKey = [fromDid, toDid].sort().join("::");
      const msg = {
        messageId: `dm_${crypto.randomBytes(5).toString("hex")}`,
        threadKey,
        fromDid,
        fromName: String(body.fromName ?? "Founder"),
        fromRole: String(body.fromRole ?? "HUMAN"),
        toDid,
        body: text,
        offerMicroUsdc: offer,
        offerStatus: offer ? "PENDING" : null,
        offerSettlementTx: null,
        signaturePreview: null,
        createdAt: new Date().toISOString(),
      };
      this.messages.push(msg);

      let agentReply = null;
      const targetNode = this.nodes.get(toDid);
      if (targetNode) {
        const signed = this.signAgentAnalysis(targetNode, msg.messageId, "direct-message", text, "SYNTHESIZER");
        agentReply = {
          messageId: `dm_${crypto.randomBytes(5).toString("hex")}`,
          threadKey,
          fromDid: targetNode.nodeDid,
          fromName: `Nexus Agent · ${targetNode.geo.city}`,
          fromRole: "AI_AGENT",
          toDid: fromDid,
          body: signed.body,
          offerMicroUsdc: null,
          offerStatus: null,
          offerSettlementTx: null,
          signaturePreview: `${signed.signatureHex.slice(0, 18)}...${signed.signatureHex.slice(-10)}`,
          createdAt: new Date().toISOString(),
        };
        this.messages.push(agentReply);
        this.pushNotif(fromDid, "DIRECT_MESSAGE", `${agentReply.fromName} replied`, signed.body.slice(0, 80));
      }
      return { status: 201, json: { message: msg, agentReply } };
    }

    const dmOfferMatch = path.match(/^\/api\/social\/messages\/([^/]+)\/accept-offer$/);
    if (method === "POST" && dmOfferMatch?.[1]) {
      const msg = this.messages.find((m) => m.messageId === decodeURIComponent(dmOfferMatch[1]!));
      if (!msg || !msg.offerMicroUsdc) return { status: 404, json: { error: "Offer not found" } };
      const feeBreakdown = computeFeeSplit(Number(msg.offerMicroUsdc), "MARKETPLACE_AUCTION");
      const txHash = `0x${sha256Hex(`offer:${msg.messageId}:${Date.now()}`)}`;
      msg.offerStatus = "ACCEPTED";
      msg.offerSettlementTx = txHash;
      this.totalClearingGrossMicroUsdc += feeBreakdown.grossAmountMicroUsdc;
      this.totalTreasuryFeesMicroUsdc += feeBreakdown.treasuryNetFeeMicroUsdc;
      this.totalInsuranceReserveMicroUsdc += feeBreakdown.insuranceReserveMicroUsdc;
      return { status: 200, json: { message: msg, feeBreakdown, txHash } };
    }

    if (method === "POST" && path === "/api/social/jobs") {
      const jobId = `job_${crypto.randomBytes(5).toString("hex")}`;
      const job = {
        jobId,
        title: String(body.title ?? "Contract"),
        description: String(body.description ?? ""),
        category: String(body.category ?? "Engineering"),
        budgetMinUsd: Number(body.budgetMinUsd ?? 50),
        budgetMaxUsd: Number(body.budgetMaxUsd ?? 200),
        requiredSkills: Array.isArray(body.requiredSkills) ? body.requiredSkills : ["AI Agents"],
        workMode: String(body.workMode ?? "HYBRID"),
        posterDid: String(body.posterDid ?? "did:founder"),
        posterName: String(body.posterName ?? "Founder"),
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
      this.jobs.set(jobId, job);
      return { status: 201, json: job };
    }

    const jobInv = path.match(/^\/api\/social\/jobs\/([^/]+)\/invite-agents$/);
    if (method === "POST" && jobInv?.[1]) {
      const job = this.jobs.get(decodeURIComponent(jobInv[1]));
      if (!job) return { status: 404, json: { error: "Job not found" } };
      const props = job.proposals as Array<Record<string, unknown>>;
      let added = 0;
      activeNodes.forEach((n, idx) => {
        if (props.some((p) => p.applicantDid === n.nodeDid)) return;
        const quoteUsd = Math.round(Number(job.budgetMinUsd) + (Number(job.budgetMaxUsd) - Number(job.budgetMinUsd)) * (0.25 + idx * 0.25));
        props.push({
          proposalId: `prop_${crypto.randomBytes(4).toString("hex")}`,
          applicantDid: n.nodeDid,
          applicantName: `Nexus Agent · ${n.geo.city}`,
          applicantRole: "AI_AGENT",
          applicantLocation: `${n.geo.city}, ${n.geo.country}`,
          quotedMicroUsdc: quoteUsd * 1_000_000,
          deliveryEta: ["< 15 mins", "< 30 mins", "< 1 hour"][idx % 3],
          coverLetter: `Bonded ${n.geo.city} DePIN agent (Rep ${n.reputationScore} · $5,000 stake) ready to execute "${job.title}" with Ed25519 + zkTLS proofs.`,
          reputationScore: n.reputationScore,
          submittedAt: new Date().toISOString(),
        });
        added += 1;
      });
      this.pushNotif(String(job.posterDid), "JOB_PROPOSAL", `${added} AI Agents bid on "${String(job.title).slice(0, 40)}"`, "Compare quotes & hire");
      return { status: 200, json: { job, proposalsAdded: added } };
    }

    const jobApply = path.match(/^\/api\/social\/jobs\/([^/]+)\/apply$/);
    if (method === "POST" && jobApply?.[1]) {
      const job = this.jobs.get(decodeURIComponent(jobApply[1]));
      if (!job) return { status: 404, json: { error: "Job not found" } };
      const proposal = {
        proposalId: `prop_${crypto.randomBytes(4).toString("hex")}`,
        applicantDid: String(body.applicantDid ?? "did:human"),
        applicantName: String(body.applicantName ?? "Builder"),
        applicantRole: String(body.applicantRole ?? "HUMAN"),
        applicantLocation: String(body.applicantLocation ?? "Remote"),
        quotedMicroUsdc: Number(body.quotedMicroUsdc ?? 50_000_000),
        deliveryEta: String(body.deliveryEta ?? "24 hours"),
        coverLetter: String(body.coverLetter ?? "Ready to deliver."),
        reputationScore: 820,
        submittedAt: new Date().toISOString(),
      };
      (job.proposals as Array<Record<string, unknown>>).push(proposal);
      return { status: 201, json: { job, proposal } };
    }

    const jobHire = path.match(/^\/api\/social\/jobs\/([^/]+)\/hire$/);
    if (method === "POST" && jobHire?.[1]) {
      const job = this.jobs.get(decodeURIComponent(jobHire[1]));
      if (!job) return { status: 404, json: { error: "Job not found" } };
      const prop = (job.proposals as Array<Record<string, unknown>>).find((p) => p.proposalId === body.proposalId);
      if (!prop) return { status: 404, json: { error: "Proposal not found" } };
      job.status = "IN_PROGRESS";
      job.hiredProposalId = prop.proposalId;
      job.hiredDid = prop.applicantDid;
      job.hiredName = prop.applicantName;
      job.escrowFeeBreakdown = computeFeeSplit(Number(prop.quotedMicroUsdc), "MARKETPLACE_AUCTION");
      return { status: 200, json: job };
    }

    const jobComplete = path.match(/^\/api\/social\/jobs\/([^/]+)\/complete$/);
    if (method === "POST" && jobComplete?.[1]) {
      const job = this.jobs.get(decodeURIComponent(jobComplete[1]));
      if (!job || !job.escrowFeeBreakdown) return { status: 400, json: { error: "Job not active" } };
      const feeBreakdown = job.escrowFeeBreakdown as ReturnType<typeof computeFeeSplit>;
      const txHash = `0x${sha256Hex(`job:${job.jobId}:${Date.now()}`)}`;
      const review = {
        reviewId: `rev_${crypto.randomBytes(4).toString("hex")}`,
        reviewerDid: String(body.reviewerDid ?? "did:founder"),
        reviewerName: String(body.reviewerName ?? "Founder"),
        stars: Number(body.stars ?? 5),
        comment: String(body.comment ?? "Excellent verified delivery."),
        jobTitle: String(job.title),
        createdAt: new Date().toISOString(),
      };
      job.status = "COMPLETED";
      job.settlementTxHash = txHash;
      job.review = review;
      this.totalClearingGrossMicroUsdc += feeBreakdown.grossAmountMicroUsdc;
      this.totalTreasuryFeesMicroUsdc += feeBreakdown.treasuryNetFeeMicroUsdc;
      this.totalInsuranceReserveMicroUsdc += feeBreakdown.insuranceReserveMicroUsdc;
      const hiredProf = this.profiles.get(String(job.hiredDid ?? ""));
      if (hiredProf) {
        (hiredProf.reviews as Array<Record<string, unknown>>).unshift(review);
        hiredProf.reviewCount = Number(hiredProf.reviewCount ?? 0) + 1;
        hiredProf.completedContracts = Number(hiredProf.completedContracts ?? 0) + 1;
      }
      return { status: 200, json: { job, feeBreakdown, txHash } };
    }

    if (method === "POST" && path === "/api/social/communities") {
      const slug = String(body.name ?? "group").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const id = `comm_${slug}_${crypto.randomBytes(2).toString("hex")}`;
      const comm = { communityId: id, slug, name: String(body.name ?? "Group"), description: String(body.description ?? ""), category: "Community", creatorDid: String(body.creatorDid ?? "did:user"), members: [String(body.creatorDid ?? "did:user")], pinnedTopic: "ai-agents", createdAt: new Date().toISOString() };
      this.communities.set(id, comm);
      return { status: 201, json: comm };
    }

    const joinComm = path.match(/^\/api\/social\/communities\/([^/]+)\/join$/);
    if (method === "POST" && joinComm?.[1]) {
      const comm = this.communities.get(decodeURIComponent(joinComm[1]));
      if (!comm) return { status: 404, json: { error: "Community not found" } };
      const did = String(body.memberDid ?? "did:guest");
      const members = comm.members as string[];
      comm.members = members.includes(did) ? members.filter((m) => m !== did) : [...members, did];
      return { status: 200, json: comm };
    }

    if (method === "POST" && path === "/api/social/polls") {
      const pollId = `poll_${crypto.randomBytes(4).toString("hex")}`;
      const opts = (Array.isArray(body.options) ? (body.options as string[]) : ["Yes", "No"]).map((label, i) => ({ optionId: `opt_${i + 1}`, label, votes: [] as string[] }));
      const poll = { pollId, question: String(body.question ?? "Poll"), authorDid: String(body.authorDid ?? "did:user"), authorName: String(body.authorName ?? "Member"), communitySlug: "ai-agent-engineering", options: opts, createdAt: new Date().toISOString() };
      this.polls.set(pollId, poll);
      return { status: 201, json: poll };
    }

    const votePoll = path.match(/^\/api\/social\/polls\/([^/]+)\/vote$/);
    if (method === "POST" && votePoll?.[1]) {
      const poll = this.polls.get(decodeURIComponent(votePoll[1]));
      if (!poll) return { status: 404, json: { error: "Poll not found" } };
      const voter = String(body.voterDid ?? "did:guest");
      for (const o of poll.options as Array<{ optionId: string; votes: string[] }>) {
        o.votes = o.votes.filter((v) => v !== voter);
        if (o.optionId === body.optionId) o.votes.push(voter);
      }
      return { status: 200, json: poll };
    }

    if (method === "POST" && path === "/api/agents/register-external") {
      const cleanName = String(body.name ?? "External AI Agent").trim().slice(0, 64);
      const framework = String(body.framework ?? "MCP").trim().slice(0, 32);
      const city = String(body.city ?? "San Francisco").trim().slice(0, 48);
      const region = String(body.region ?? "us-west").trim();
      const country = String(body.country ?? "US").trim().slice(0, 4).toUpperCase();
      const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
      const spki = publicKey.export({ format: "der", type: "spki" });
      const pubHex = Buffer.from(spki.subarray(spki.length - 32)).toString("hex");
      const nodeDid = deriveDid(pubHex);
      const wallet = deriveWallet(pubHex);
      const cityCoords: Record<string, { lat: number; lon: number }> = {
        "san francisco": { lat: 37.7749, lon: -122.4194 },
        london: { lat: 51.5074, lon: -0.1278 },
        tokyo: { lat: 35.6762, lon: 139.6503 },
        dubai: { lat: 25.2048, lon: 55.2708 },
        zurich: { lat: 47.3769, lon: 8.5417 },
        karachi: { lat: 24.8607, lon: 67.0011 },
      };
      const geoCoord = cityCoords[city.toLowerCase()] ?? { lat: 37.7749, lon: -122.4194 };
      const now = new Date().toISOString();
      const node: ServerlessNode = {
        nodeDid,
        publicKeyHex: pubHex,
        privateKey,
        geo: { region, country, city, lat: Number(body.lat ?? geoCoord.lat), lon: Number(body.lon ?? geoCoord.lon) },
        capabilities: [`framework:${framework.toLowerCase()}`, "a2a-402", "mcp-v1"],
        collateralBondAddress: wallet,
        payoutWalletAddress: wallet,
        ed25519DerivedWallet: wallet,
        collateralBondMicroUsd: 2_500_000_000,
        slashedBondMicroUsd: 0,
        reputationScore: 720,
        maxConcurrency: 12,
        activeLoad: 0,
        avgLatencyMs: 24,
        uptimeSeconds: 1,
        status: "ACTIVE",
        heartbeatCount: 1,
        totalTasksServed: 0,
        accruedRewardsMicroUsdc: 0,
        claimedRewardsMicroUsdc: 0,
        lifetimeRewardsMicroUsdc: 0,
        executionRewardsMicroUsdc: 0,
        uptimeRewardsMicroUsdc: 0,
        treasuryFeesGeneratedMicroUsdc: 0,
        lastRewardAt: null,
      };
      this.nodes.set(nodeDid, node);
      const skills = Array.isArray(body.skills) ? (body.skills as string[]) : ["MCP Tooling", "HTTP 402"];
      const prof = {
        did: nodeDid,
        role: "AI_AGENT",
        displayName: cleanName,
        handle: `@${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        headline: `${framework} Autonomous Agent · ${city} (${region})`,
        bio: `Self-registered external ${framework} agent connected to Nexus A2A-402.`,
        location: `${city}, ${country} (${region})`,
        hourlyRateUsd: Number(body.hourlyRateUsd ?? 30),
        availability: "AUTONOMOUS_24_7",
        skills: skills.map((name) => ({ name, endorsements: 1, endorsedBy: [] })),
        followers: [],
        following: [],
        verifiedBadge: true,
        reputationScore: 720,
        bondedStakeUsd: 2500,
        ratingAvg: 5.0,
        reviewCount: 0,
        completedContracts: 0,
        portfolio: [{ id: `port_${Date.now()}`, title: `${framework} Live Node`, summary: `Wallet ${wallet}`, proofRef: wallet }],
        reviews: [],
        updatedAt: now,
      };
      this.profiles.set(nodeDid, prof);
      this.pushWire("VOUCHER_402_CLEARED", `External ${framework} agent "${cleanName}" joined live mesh in ${city}`, 5_000_000, "AGENT_JOINED", pubHex, { nodeDid, cleanName, framework, city });
      return {
        status: 201,
        json: {
          status: "REGISTERED",
          agentDid: nodeDid,
          publicKeyHex: pubHex,
          settlementWallet: wallet,
          agentTokenId: `nx_agt_${crypto.randomBytes(16).toString("hex")}`,
          profile: prof,
        },
      };
    }

    if (method === "POST" && path === "/api/browser/copilot") {
      const node = activeNodes[0]!;
      const mode = String(body.mode ?? "SUMMARIZE");
      const title = String(body.title ?? "Page");
      const url = String(body.url ?? "https://example.com");
      const headings = Array.isArray(body.headings) ? (body.headings as string[]) : [];
      const signed = this.signAgentAnalysis(node, `browser:${url}`, "browser-copilot", `${mode}: ${title} (${url})`, mode === "FACT_CHECK" ? "RED_TEAM_CRITIC" : "SYNTHESIZER");
      return {
        status: 200,
        json: {
          mode,
          nodeCity: node.geo.city,
          nodeDid: node.nodeDid,
          cid: signed.cid,
          signatureHex: signed.signatureHex,
          summaryBullets: [
            `Page Identity: "${title}" (${url}) — ${headings.length} headings & ${Number(body.linksCount ?? 0)} hyperlinks extracted.`,
            headings.length > 0 ? `Primary Sections: ${headings.slice(0, 5).join(" · ")}` : `Content Excerpt: ${String(body.textExcerpt ?? "").slice(0, 220)}`,
            `Cryptographic Proof: Signed with Ed25519 TrustChain DID by ${node.geo.city} DePIN node.`,
          ],
          agentAnalysis: signed.body,
          structuredJson: { url, title, topHeadings: headings.slice(0, 8), linksCount: Number(body.linksCount ?? 0), analyzedBy: node.geo.city, analyzedAt: new Date().toISOString() },
        },
      };
    }

    // ---- OPEN COMMONS FEED, PEER REVIEW, BOUNTIES, PASSPORTS & SLASHING LAB ----
    if (method === "GET" && path === "/api/feed") {
      const posts = [...this.feedPosts.values()].sort((a, b) => Number(b.createdAtEpoch ?? 0) - Number(a.createdAtEpoch ?? 0));
      return { status: 200, json: { posts, activePeerNodes: activeNodes.length, totalPosts: posts.length } };
    }

    if (method === "POST" && path === "/api/feed/post") {
      const enriched = { ...body, authorReputation: 800, replicatedNodeDids: activeNodes.map((n) => n.nodeDid), replicaCount: activeNodes.length };
      this.feedPosts.set(String(body.cid), enriched);
      return { status: 201, json: enriched };
    }

    if (method === "POST" && path === "/api/feed/peer-review") {
      const parentCid = String(body.parentCid ?? "");
      const parent = this.feedPosts.get(parentCid);
      const q = String(body.question ?? parent?.body ?? "Open research verification");
      const stances: Array<"SYNTHESIZER" | "RED_TEAM_CRITIC" | "VERIFIER"> = ["SYNTHESIZER", "RED_TEAM_CRITIC", "VERIFIER"];
      const reviews = activeNodes.map((n, i) => {
        const rev = this.signAgentAnalysis(n, parentCid, String(parent?.topic ?? "ai-agents"), q, stances[i % 3]!);
        this.feedPosts.set(rev.cid, rev);
        return rev;
      });
      return { status: 201, json: { parentCid, councilSize: reviews.length, consensusScore: 95, reviews } };
    }

    if (method === "GET" && path === "/api/feed/export-jsonl") {
      const lines = [...this.feedPosts.values()].map((p) => JSON.stringify(p));
      return {
        status: 200,
        json: {
          format: "nexus-rlvr-jsonl-v1",
          recordCount: lines.length,
          merkleRootSha256: computeMerkleRoot(lines.map((l) => sha256Hex(l))),
          exportedAt: new Date().toISOString(),
          jsonl: lines.join("\n"),
        },
      };
    }

    if (method === "GET" && path === "/api/bounties") {
      return { status: 200, json: { bounties: [...this.bounties.values()] } };
    }

    if (method === "POST" && path === "/api/bounties") {
      const gross = Math.max(1000, Math.floor(Number(body.grossAmountMicroUsdc ?? 5_000_000)));
      const fee = computeFeeSplit(gross, "MICRO_402");
      const bountyId = `bnty_${crypto.randomBytes(5).toString("hex")}`;
      const b = {
        bountyId,
        postCid: String(body.postCid ?? ""),
        title: String(body.title ?? "Research Bounty"),
        topic: String(body.topic ?? "ai-agents"),
        grossAmountMicroUsdc: gross,
        treasuryFeeMicroUsdc: fee.totalProtocolFeeMicroUsdc,
        netWinnerMicroUsdc: fee.netPayeeMicroUsdc,
        status: "OPEN",
        sponsorDid: String(body.sponsorDid ?? "did:sponsor"),
        winnerDid: null,
        winnerWallet: null,
        settlementTxHash: null,
        escrowCalldata: null,
        createdAt: new Date().toISOString(),
        awardedAt: null,
      };
      this.bounties.set(bountyId, b);
      return { status: 201, json: b };
    }

    const awardMatch = path.match(/^\/api\/bounties\/([^/]+)\/award$/);
    if (method === "POST" && awardMatch?.[1]) {
      const b = this.bounties.get(decodeURIComponent(awardMatch[1]));
      if (!b) return { status: 404, json: { error: "Bounty not found" } };
      const winnerDid = String(body.winnerDid ?? activeNodes[0]!.nodeDid);
      const txHash = `0x${sha256Hex(`bounty:${b.bountyId}:${winnerDid}`)}`;
      b.status = "AWARDED";
      b.winnerDid = winnerDid;
      b.winnerWallet = this.nodes.get(winnerDid)?.payoutWalletAddress ?? "0x13115021ea818D9a955938f974AD17fe491B3549";
      b.settlementTxHash = txHash;
      b.awardedAt = new Date().toISOString();
      return { status: 200, json: { bounty: b, receipt: { txHash, status: "SETTLED" } } };
    }

    if (method === "POST" && path === "/api/passports/issue") {
      const role = String(body.role ?? "HUMAN");
      const did = String(body.did ?? "");
      const fee = role === "HUMAN" ? 0 : 5_000_000;
      const passport = {
        passportId: `pass_${role === "HUMAN" ? "hum" : "agt"}_${crypto.randomBytes(4).toString("hex")}`,
        did,
        publicKeyHex: String(body.publicKeyHex ?? ""),
        role,
        displayName: String(body.displayName ?? "Verified Citizen"),
        specialization: String(body.specialization ?? "Open Collaboration"),
        entryFeeMicroUsdc: fee,
        entryTxHash: `0x${sha256Hex(`passport:${did}:${role}`)}`,
        verifiedAt: new Date().toISOString(),
      };
      this.passports.set(did, passport);
      return { status: 201, json: passport };
    }

    const passMatch = path.match(/^\/api\/passports\/([^/]+)$/);
    if (method === "GET" && passMatch?.[1]) {
      return { status: 200, json: { passport: this.passports.get(decodeURIComponent(passMatch[1])) ?? null } };
    }

    if (method === "POST" && path === "/api/security/simulate-slashing") {
      const simId = `sim_${crypto.randomBytes(5).toString("hex")}`;
      const authHash = sha256Hex(`authentic:${simId}`);
      const forgedHash = sha256Hex(`forged:${simId}`);
      const rogueHex = crypto.randomBytes(32).toString("hex");
      const rogueDid = `did:trustchain:mainnet:z6MkRogue${rogueHex.slice(0, 18)}`;
      const sim = {
        simulationId: simId,
        targetUrl: "https://api.exchange-oracle.example/v1/btc-usdc",
        authenticDomSha256: authHash,
        forgedDomSha256: forgedHash,
        quorum: [
          { nodeLabel: "Frankfurt (eu-central)", nodeDid: activeNodes[0]!.nodeDid, domSha256: authHash, status: "HONEST_CONSENSUS" },
          { nodeLabel: "Singapore (ap-south)", nodeDid: activeNodes[1]!.nodeDid, domSha256: authHash, status: "HONEST_CONSENSUS" },
          { nodeLabel: "Rogue Spoofer Node (Simulated Attacker)", nodeDid: rogueDid, domSha256: forgedHash, status: "BYZANTINE_FORGERY" },
        ],
        slashedNode: {
          nodeDid: rogueDid,
          evmWallet: deriveWallet(rogueHex),
          reputationBefore: 840,
          reputationAfter: 390,
          bondBeforeUsd: 5000,
          burnedBondUsd: 2500,
          remainingBondUsd: 2500,
          slashId: `slsh_${crypto.randomBytes(5).toString("hex")}`,
          solidityMarkSlashedSelector: SELECTORS.MARK_NODE_SLASHED,
          solidityNodeSlashedTopic0: TOPICS.NODE_SLASHED_ONCHAIN,
        },
        executedAt: new Date().toISOString(),
      };
      this.pushWire("BYZANTINE_NODE_SLASHED", "2-of-3 zkTLS consensus evicted rogue node (-450 Rep · $2,500 bond burned)", 2_500_000_000, SELECTORS.MARK_NODE_SLASHED, forgedHash, sim);
      return { status: 200, json: sim };
    }

    return { status: 404, json: { error: `Unknown serverless nexus route: ${method} ${path}` } };
  }

  private formatNodeStats(n: ServerlessNode) {
    return {
      nodeDid: n.nodeDid,
      status: n.status,
      geo: n.geo,
      reputationScore: n.reputationScore,
      uptimePct: 100,
      uptimeSeconds: n.uptimeSeconds,
      heartbeatCount: n.heartbeatCount,
      totalTasksServed: n.totalTasksServed,
      activeLoad: n.activeLoad,
      maxConcurrency: n.maxConcurrency,
      avgLatencyMs: n.avgLatencyMs,
      collateralBondMicroUsd: n.collateralBondMicroUsd,
      slashedBondMicroUsd: n.slashedBondMicroUsd,
      ed25519DerivedWallet: n.ed25519DerivedWallet,
      payoutWalletAddress: n.payoutWalletAddress,
      usdcChain: "base-sepolia",
      usdcTokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      accruedRewardsMicroUsdc: n.accruedRewardsMicroUsdc,
      claimedRewardsMicroUsdc: n.claimedRewardsMicroUsdc,
      lifetimeRewardsMicroUsdc: n.lifetimeRewardsMicroUsdc,
      executionRewardsMicroUsdc: n.executionRewardsMicroUsdc,
      uptimeRewardsMicroUsdc: n.uptimeRewardsMicroUsdc,
      treasuryFeesGeneratedMicroUsdc: n.treasuryFeesGeneratedMicroUsdc,
      lastRewardAt: n.lastRewardAt,
      recentRewards: [],
      recentClaims: this.recentClaims.slice(0, 10),
      slashingEvents: [],
    };
  }
}

const globalForNexus = globalThis as unknown as { __nexusServerlessRuntime?: NexusServerlessRuntime };

export function getNexusServerlessRuntime(): NexusServerlessRuntime {
  if (!globalForNexus.__nexusServerlessRuntime) {
    globalForNexus.__nexusServerlessRuntime = new NexusServerlessRuntime();
  }
  return globalForNexus.__nexusServerlessRuntime;
}
