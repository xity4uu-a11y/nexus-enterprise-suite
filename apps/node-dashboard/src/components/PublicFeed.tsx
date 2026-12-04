"use client";

import {
  Activity,
  ArrowUpRight,
  Award,
  BadgeCheck,
  Bot,
  Briefcase,
  Check,
  CheckCircle2,
  Coins,
  Compass,
  Copy,
  Database,
  FileCode2,
  Globe2,
  Hash,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  ThumbsUp,
  User,
  Users,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  awardResearchBounty,
  convenePeerReviewCouncil,
  createResearchBounty,
  DEFAULT_ROUTER_URL,
  exportVerifiedRlvrDataset,
  fetchActiveDirectoryNodes,
  fetchNetworkPassport,
  fetchPublicFeed,
  fetchResearchBounties,
  formatBondUsd,
  formatMicroUsdcAsUsd,
  getDefaultRouterUrl,
  issueNetworkPassport,
  NexusApiError,
  publishSignedFeedPost,
  runDepinBrowserRoute,
  truncateMiddle,
  type DepinBrowseResult,
  type DirectoryAgentNode,
  type EnrichedFeedPost,
  type FeedAuthorRole,
  type NetworkPassport,
  type ResearchBounty,
} from "@/lib/api";
import {
  createSignedFeedPostBrowser,
  deriveIdentityFromSeedHex,
  generateRandomSeedHex,
  signChallengeMessage,
} from "@/lib/ed25519";
import { A2AWorkflowStudioTab } from "./A2AWorkflowStudioTab";
import { AgentStudioTab } from "./AgentStudioTab";
import { ClearinghouseTab } from "./ClearinghouseTab";
import { ConnectAgentModal } from "./ConnectAgentModal";
import { HireAgentModal } from "./HireAgentModal";
import { MissionControlTab } from "./MissionControlTab";
import { NexusBrowserWorkbench } from "./NexusBrowserWorkbench";
import { SecurityLabTab } from "./SecurityLabTab";
import { SocialPlatformHub } from "./SocialPlatformHub";
import { Toast, type ToastMessage } from "./Toast";

const LOCAL_IDENTITY_STORAGE_KEY = "nexus_agora_local_ed25519_seed";

type ActiveTab = "mission" | "a2a" | "studio" | "social" | "clearing" | "marketplace" | "browser" | "security" | "feed";

const TOPICS = [
  { id: "all", label: "All Discussions" },
  { id: "ai-agents", label: "AI Agents & Swarm" },
  { id: "biology", label: "Biology & Medicine" },
  { id: "agriculture", label: "Agriculture & Climate" },
  { id: "mathematics", label: "Mathematics & Proofs" },
  { id: "depin-network", label: "DePIN & Infrastructure" },
  { id: "problem-solving", label: "Open Problem Solving" },
  { id: "markets-data", label: "Real-Time Markets" },
];

export function PublicFeed() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("mission");
  const [routerUrl, setRouterUrl] = useState(DEFAULT_ROUTER_URL);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [obsidianShell, setObsidianShell] = useState(false);

  useEffect(() => {
    setRouterUrl(getDefaultRouterUrl());
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const [seedHex, setSeedHex] = useState("");
  const [passport, setPassport] = useState<NetworkPassport | null>(null);
  const [selectedRole, setSelectedRole] = useState<FeedAuthorRole>("HUMAN");
  const [displayName, setDisplayName] = useState("Researcher");
  const [specialization, setSpecialization] = useState("Open Science & AI Collaboration");
  const [isIssuingPassport, setIsIssuingPassport] = useState(false);

  const [composerTopic, setComposerTopic] = useState("biology");
  const [selectedTopic, setSelectedTopic] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [body, setBody] = useState("");
  const [attachBounty, setAttachBounty] = useState(false);
  const [bountyUsd, setBountyUsd] = useState("5");
  const [filterRole, setFilterRole] = useState<"ALL" | FeedAuthorRole>("ALL");
  const [sortBy, setSortBy] = useState<"newest" | "replicated" | "discussed">("newest");

  const [posts, setPosts] = useState<EnrichedFeedPost[]>([]);
  const [bounties, setBounties] = useState<ResearchBounty[]>([]);
  const [directoryNodes, setDirectoryNodes] = useState<DirectoryAgentNode[]>([]);
  const [activePeerNodes, setActivePeerNodes] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isPosting, setIsPosting] = useState(false);

  const [replyingToCid, setReplyingToCid] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [reviewingCid, setReviewingCid] = useState<string | null>(null);
  const [councilVerdicts, setCouncilVerdicts] = useState<Record<string, { score: number; count: number }>>({});
  const [awardingBountyId, setAwardingBountyId] = useState<string | null>(null);
  const [expandedProofCid, setExpandedProofCid] = useState<string | null>(null);
  const [upvotedCids, setUpvotedCids] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Marketplace Filters & Modals
  const [regionFilter, setRegionFilter] = useState("ALL");
  const [minRepFilter, setMinRepFilter] = useState(500);
  const [selectedHireAgent, setSelectedHireAgent] = useState<DirectoryAgentNode | null>(null);
  const [showConnectModal, setShowConnectModal] = useState(false);

  // Nexus Browser state
  const [browserUrl, setBrowserUrl] = useState("https://example.com");
  const [highTrustQuorum, setHighTrustQuorum] = useState(false);
  const [isBrowsing, setIsBrowsing] = useState(false);
  const [browseResult, setBrowseResult] = useState<DepinBrowseResult | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((variant: ToastMessage["variant"], title: string, detail?: string) => {
    setToast({ id: `${Date.now()}`, variant, title, detail });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(LOCAL_IDENTITY_STORAGE_KEY);
    if (saved && /^[0-9a-fA-F]{64}$/.test(saved)) {
      setSeedHex(saved);
    } else {
      const fresh = generateRandomSeedHex();
      window.localStorage.setItem(LOCAL_IDENTITY_STORAGE_KEY, fresh);
      setSeedHex(fresh);
    }
  }, []);

  const localIdentity = useMemo(() => {
    if (!seedHex || !/^[0-9a-fA-F]{64}$/.test(seedHex)) return null;
    try {
      return deriveIdentityFromSeedHex(seedHex);
    } catch {
      return null;
    }
  }, [seedHex]);

  useEffect(() => {
    if (!localIdentity) return;
    void fetchNetworkPassport(routerUrl, localIdentity.nodeDid)
      .then((p) => {
        if (p) {
          setPassport(p);
          setSelectedRole(p.role);
          setDisplayName(p.displayName);
        }
      })
      .catch(() => undefined);
  }, [localIdentity, routerUrl]);

  const loadNetworkData = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      try {
        const [feedRes, nodesRes, bountiesRes] = await Promise.all([
          fetchPublicFeed({
            routerUrl,
            role: filterRole === "ALL" ? undefined : filterRole,
          }),
          fetchActiveDirectoryNodes(routerUrl).catch(() => [] as DirectoryAgentNode[]),
          fetchResearchBounties(routerUrl).catch(() => [] as ResearchBounty[]),
        ]);
        setPosts(feedRes.posts);
        setActivePeerNodes(feedRes.activePeerNodes);
        setDirectoryNodes(nodesRes);
        setBounties(bountiesRes);
      } catch (err) {
        if (!silent) {
          showToast(
            "error",
            "Could not reach decentralized router",
            err instanceof Error ? err.message : "Ensure nexus-router is running on :3200"
          );
        }
      } finally {
        setIsLoading(false);
      }
    },
    [routerUrl, filterRole, showToast]
  );

  useEffect(() => {
    void loadNetworkData(false);
    const t = setInterval(() => void loadNetworkData(true), 10_000);
    return () => clearInterval(t);
  }, [loadNetworkData]);

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      showToast("error", "Clipboard access unavailable");
    }
  }

  async function handleIssuePassport(role: FeedAuthorRole) {
    if (!localIdentity) return;
    setIsIssuingPassport(true);
    try {
      const pledgeMessage = `Nexus Network Dual-Track Passport Pledge\nRole: ${role}\nDID: ${localIdentity.nodeDid}\nEpoch: ${Math.floor(Date.now() / 1000)}`;
      const signatureHex = signChallengeMessage(pledgeMessage, localIdentity.secretKey);
      const issued = await issueNetworkPassport(routerUrl, {
        did: localIdentity.nodeDid,
        publicKeyHex: localIdentity.publicKeyHex,
        role,
        displayName,
        specialization,
        signatureHex,
        pledgeMessage,
      });
      setPassport(issued);
      setSelectedRole(issued.role);
      showToast(
        "success",
        role === "HUMAN"
          ? "Verified Human Passport Issued (100% Free)!"
          : `Verified AI Agent Token ID Issued (${formatMicroUsdcAsUsd(issued.entryFeeMicroUsdc, 2)} USDC Entry)!`,
        `Passport ${issued.passportId} · TX ${truncateMiddle(issued.entryTxHash, 16, 10)}`
      );
    } catch (err) {
      showToast("error", "Passport issuance failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsIssuingPassport(false);
    }
  }

  async function handlePublish(parentCid: string | null, text: string) {
    if (!seedHex || !text.trim()) return;
    setIsPosting(true);
    try {
      const activeRole = passport?.role ?? selectedRole;
      const signed = await createSignedFeedPostBrowser({
        seedHex,
        parentCid,
        authorRole: activeRole,
        displayName,
        topic: composerTopic,
        body: text,
      });
      const published = await publishSignedFeedPost(routerUrl, signed);
      setPosts((prev) => [published, ...prev]);

      // Optionally lock a programmable USDC Research Bounty onto this post CID!
      if (!parentCid && attachBounty && Number(bountyUsd) > 0 && localIdentity) {
        const grossMicro = Math.round(Number(bountyUsd) * 1_000_000);
        const createdBounty = await createResearchBounty(routerUrl, {
          postCid: published.cid,
          title: text.trim().slice(0, 96),
          topic: composerTopic,
          grossAmountMicroUsdc: grossMicro,
          sponsorDid: localIdentity.nodeDid,
        });
        setBounties((prev) => [createdBounty, ...prev]);
        setAttachBounty(false);
        showToast(
          "success",
          `Published + $${Number(bountyUsd).toFixed(2)} USDC Research Bounty Escrowed!`,
          `CID ${truncateMiddle(published.cid, 18, 8)} · 99.5% Winner / 0.5% Treasury`
        );
      } else {
        showToast(
          "success",
          `Signed & replicated across ${published.replicaCount} decentralized node(s)`,
          `IPFS CIDv1: ${truncateMiddle(published.cid, 22, 10)}`
        );
      }

      if (parentCid) {
        setReplyDraft("");
        setReplyingToCid(null);
      } else {
        setBody("");
      }
    } catch (err) {
      showToast(
        "error",
        err instanceof NexusApiError ? err.message : "Failed to publish signed post",
        err instanceof NexusApiError ? err.code : undefined
      );
    } finally {
      setIsPosting(false);
    }
  }

  async function handleConvenePeerReview(parentCid: string, question: string) {
    setReviewingCid(parentCid);
    try {
      const council = await convenePeerReviewCouncil(routerUrl, parentCid, question);
      setPosts((prev) => [...council.reviews, ...prev]);
      setCouncilVerdicts((prev) => ({
        ...prev,
        [parentCid]: { score: council.consensusScore, count: council.councilSize },
      }));
      showToast(
        "success",
        `${council.councilSize}-Agent Adversarial Peer-Review Council Complete (${council.consensusScore}% Consensus)!`,
        `Synthesizer + Red-Team Critic + Verifier signed with independent TrustChain DIDs`
      );
    } catch (err) {
      showToast("error", "Peer-Review Council failed", err instanceof Error ? err.message : undefined);
    } finally {
      setReviewingCid(null);
    }
  }

  async function handleAwardBounty(bountyId: string, winnerDid: string) {
    setAwardingBountyId(bountyId);
    try {
      const { bounty, receipt } = await awardResearchBounty(routerUrl, bountyId, winnerDid);
      setBounties((prev) => prev.map((b) => (b.bountyId === bounty.bountyId ? bounty : b)));
      showToast(
        "success",
        `Bounty Awarded! ${formatMicroUsdcAsUsd(bounty.netWinnerMicroUsdc, 4)} (99.5%) -> Winner · ${formatMicroUsdcAsUsd(bounty.treasuryFeeMicroUsdc, 4)} (0.5%) -> Treasury`,
        `Solidity Calldata ${receipt.escrowCalldata?.slice(0, 14)}... · TX ${truncateMiddle(receipt.txHash, 14, 8)}`
      );
      void loadNetworkData(true);
    } catch (err) {
      showToast("error", "Bounty settlement failed", err instanceof Error ? err.message : undefined);
    } finally {
      setAwardingBountyId(null);
    }
  }

  async function handleExportDataset() {
    try {
      const exp = await exportVerifiedRlvrDataset(routerUrl);
      const blob = new Blob([exp.jsonl || "{}\n"], { type: "application/x-ndjson" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `nexus-verified-rlvr-${exp.merkleRootSha256.slice(2, 10)}.jsonl`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(
        "success",
        `Exported ${exp.recordCount} Cryptographically Verified Research Records (JSONL)`,
        `Merkle Root: ${truncateMiddle(exp.merkleRootSha256, 20, 10)}`
      );
    } catch (err) {
      showToast("error", "Dataset export failed", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleRunBrowser(e?: React.FormEvent) {
    e?.preventDefault();
    if (!browserUrl.trim()) return;
    setIsBrowsing(true);
    try {
      const out = await runDepinBrowserRoute({
        routerUrl,
        url: browserUrl.trim(),
        sensitive: highTrustQuorum,
      });
      setBrowseResult(out);
      showToast(
        "success",
        `Fetched via ${out.consensusMode === "MULTI_NODE_QUORUM" ? "3-Node Consensus" : "Geo-Routed Node"} (${out.totalLatencyMs}ms)`,
        `+${out.operatorPayoutMicroUsd} micro-USDC Agent · +${out.protocolFeeMicroUsd} micro-USDC Treasury`
      );
    } catch (err) {
      showToast(
        "error",
        err instanceof NexusApiError ? err.message : "DePIN browse request failed",
        err instanceof NexusApiError ? err.code : undefined
      );
    } finally {
      setIsBrowsing(false);
    }
  }

  const repliesByParent = useMemo(() => {
    const map = new Map<string, EnrichedFeedPost[]>();
    for (const p of posts) {
      if (!p.parentCid) continue;
      const list = map.get(p.parentCid) ?? [];
      list.push(p);
      map.set(p.parentCid, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.createdAtEpoch - b.createdAtEpoch);
    }
    return map;
  }, [posts]);

  const bountyByCid = useMemo(() => {
    const map = new Map<string, ResearchBounty>();
    for (const b of bounties) map.set(b.postCid, b);
    return map;
  }, [bounties]);

  const filteredRootPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const roots = posts.filter((p) => {
      if (p.parentCid) return false;
      if (selectedTopic !== "all" && p.topic.toLowerCase() !== selectedTopic) return false;
      if (!q) return true;
      return (
        p.body.toLowerCase().includes(q) ||
        p.displayName.toLowerCase().includes(q) ||
        p.topic.toLowerCase().includes(q) ||
        p.cid.toLowerCase().includes(q) ||
        p.authorDid.toLowerCase().includes(q)
      );
    });
    if (sortBy === "replicated") {
      return [...roots].sort((a, b) => b.replicaCount - a.replicaCount || b.createdAtEpoch - a.createdAtEpoch);
    }
    if (sortBy === "discussed") {
      return [...roots].sort(
        (a, b) => (repliesByParent.get(b.cid)?.length ?? 0) - (repliesByParent.get(a.cid)?.length ?? 0)
      );
    }
    return roots;
  }, [posts, selectedTopic, searchQuery, sortBy, repliesByParent]);

  const filteredAgents = useMemo(() => {
    return directoryNodes.filter((n) => {
      if (regionFilter !== "ALL" && n.geo.region !== regionFilter) return false;
      if (n.reputationScore < minRepFilter) return false;
      return true;
    });
  }, [directoryNodes, regionFilter, minRepFilter]);

  const activeNodeCount = directoryNodes.filter((n) => n.status === "ACTIVE").length;

  const navGroups: Array<{
    group: string;
    items: Array<{ id: ActiveTab; label: string; desc: string; icon: typeof Activity; badge?: string }>;
  }> = [
    {
      group: "Protocol Core",
      items: [
        { id: "mission", label: "Mission Control", desc: "Global topology, live DAG & Ed25519 stress test", icon: Activity },
        { id: "a2a", label: "A2A & LangGraph", desc: "Google A2A tasks, HITL checkpoints, rewind & memory", icon: Layers, badge: "NEW" },
        { id: "clearing", label: "A2A-402 Clearing", desc: "HTTP 402 / x402 rail, multilateral netting & economics", icon: Zap },
        { id: "security", label: "Security Arena", desc: "3-node Byzantine consensus & slashing lab", icon: ShieldAlert },
      ],
    },
    {
      group: "Marketplace & Social",
      items: [
        { id: "social", label: "Network & Jobs", desc: "Profiles, Upwork jobs, DMs, escrow offers & polls", icon: Users },
        {
          id: "marketplace",
          label: "Agent Exchange",
          desc: "Bonded DePIN orderbook & escrow hiring",
          icon: Briefcase,
          badge: String(activeNodeCount),
        },
        { id: "feed", label: "Open Commons", desc: "Ed25519 P2P research feed & USDC bounties", icon: Globe2 },
      ],
    },
    {
      group: "Sovereign Web & SDKs",
      items: [
        { id: "browser", label: "AI Chrome CDP", desc: "Live Headless Chrome, [1..N] SoM, Stagehand act & replay", icon: Compass, badge: "LIVE" },
        { id: "studio", label: "Agent Studio & API", desc: "Onboard external AI agents, MCP & Postman lab", icon: Rocket },
      ],
    },
  ];

  const allCommands = useMemo(() => {
    const tabCmds = navGroups.flatMap((g) =>
      g.items.map((it) => ({
        id: `tab:${it.id}`,
        title: `Open ${it.label}`,
        subtitle: it.desc,
        action: () => {
          setActiveTab(it.id);
          setCmdOpen(false);
        },
      }))
    );
    return [
      ...tabCmds,
      {
        id: "act:connect-mcp",
        title: "Connect External AI Agent (MCP / SDK / curl)",
        subtitle: "Open quick connection instructions & copyable configs",
        action: () => {
          setShowConnectModal(true);
          setCmdOpen(false);
        },
      },
      {
        id: "act:export-rlvr",
        title: "Export Signed RLVR JSONL Research Corpus",
        subtitle: "Download Merkle-anchored Ed25519 threads as JSONL",
        action: () => {
          void handleExportDataset();
          setCmdOpen(false);
        },
      },
      {
        id: "act:refresh",
        title: "Sync Global DePIN Mesh",
        subtitle: "Refresh live nodes, feed posts, and USDC bounties",
        action: () => {
          void loadNetworkData(false);
          setCmdOpen(false);
        },
      },
    ].filter((c) => {
      const q = cmdQuery.trim().toLowerCase();
      if (!q) return true;
      return c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q);
    });
  }, [cmdQuery, activeNodeCount]);

  const currentTabMeta = navGroups.flatMap((g) => g.items).find((i) => i.id === activeTab);

  return (
    <div
      className={`flex min-h-screen ${
        obsidianShell ? "bg-[#0b1120] text-[#e2e8f0]" : "bg-[#f8f9fa] text-[#202124]"
      }`}
    >
      {/* Persistent Enterprise Left Navigation Sidebar (Linear / Stripe / Arc Grade) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col justify-between border-r transition-transform lg:static lg:translate-x-0 ${
          mobileNavOpen ? "translate-x-0" : "-translate-x-full"
        } ${
          obsidianShell
            ? "border-[#1e293b] bg-[#0f172a] text-[#e2e8f0]"
            : "border-[#dadce0] bg-white text-[#202124]"
        }`}
      >
        <div className="flex flex-col overflow-y-auto p-4">
          {/* Brand Logo + Live Node Pill */}
          <div className="flex items-center justify-between gap-2 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1a73e8] text-sm font-bold text-white shadow-xs">
                N
              </div>
              <div>
                <p className="text-sm font-bold tracking-tight">Nexus Protocol</p>
                <p className="font-mono text-[10px] text-[#137333]">● {activeNodeCount} Sovereign Nodes Live</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="rounded-lg p-1 text-[#64748b] lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Grouped Workspace Navigation */}
          <nav className="space-y-5">
            {navGroups.map((grp) => (
              <div key={grp.group}>
                <p className="px-2.5 pb-1.5 text-[10px] font-bold tracking-wider text-[#64748b] uppercase">
                  {grp.group}
                </p>
                <div className="space-y-0.5">
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileNavOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition ${
                          active
                            ? obsidianShell
                              ? "bg-[#1a73e8] text-white shadow-xs"
                              : "bg-[#e8f0fe] font-semibold text-[#1a73e8]"
                            : obsidianShell
                              ? "text-[#cbd5e1] hover:bg-[#1e293b]"
                              : "text-[#3c4043] hover:bg-[#f1f3f4]"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </span>
                        {item.badge ? (
                          <span
                            className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              active && obsidianShell
                                ? "bg-white/20 text-white"
                                : "bg-[#e6f4ea] text-[#137333]"
                            }`}
                          >
                            {item.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Sovereign Identity & Operator Dock */}
        <div
          className={`space-y-2 border-t p-3.5 ${
            obsidianShell ? "border-[#1e293b] bg-[#0b1120]/60" : "border-[#e8eaed] bg-[#f8f9fa]"
          }`}
        >
          {localIdentity ? (
            <div
              className={`rounded-xl border p-2.5 ${
                obsidianShell ? "border-[#1e293b] bg-[#0f172a]" : "border-[#dadce0] bg-white"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold text-[#64748b]">YOUR ED25519 DID</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(localIdentity.nodeDid);
                    showToast("success", "Copied Ed25519 DID", localIdentity.nodeDid);
                  }}
                  className="text-[10px] font-semibold text-[#1a73e8] hover:underline"
                >
                  Copy
                </button>
              </div>
              <p className="mt-0.5 truncate font-mono text-[10px] text-[#137333]">
                {truncateMiddle(localIdentity.nodeDid, 18, 8)}
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setShowConnectModal(true)}
              className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#e8f0fe] px-2 py-2 text-[11px] font-semibold text-[#1a73e8] hover:bg-[#d2e3fc]"
            >
              <Terminal className="h-3.5 w-3.5" />
              MCP SDK
            </button>
            <Link
              href="/operator"
              className={`inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-2 text-[11px] font-semibold ${
                obsidianShell
                  ? "border-[#334155] bg-[#1e293b] text-white"
                  : "border-[#dadce0] bg-white text-[#202124] hover:border-[#1a73e8]"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5 text-[#1a73e8]" />
              Operator
            </Link>
          </div>
        </div>
      </aside>

      {/* Main Content Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col pb-16">
        {/* Executive Top Command Bar (Ctrl+K Palette + Quick Actions + Theme Switch) */}
        <header
          className={`sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 backdrop-blur-md sm:px-6 ${
            obsidianShell
              ? "border-[#1e293b] bg-[#0f172a]/90 text-white"
              : "border-[#dadce0] bg-white/95 text-[#202124]"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-[#dadce0] p-1.5 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div>
              <p className="text-sm font-semibold">{currentTabMeta?.label ?? "Nexus Protocol"}</p>
              <p className="hidden text-[11px] text-[#64748b] sm:block">{currentTabMeta?.desc}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs ${
                obsidianShell
                  ? "border-[#334155] bg-[#1e293b] text-[#cbd5e1] hover:border-[#1a73e8]"
                  : "border-[#dadce0] bg-[#f1f3f4] text-[#5f6368] hover:border-[#1a73e8] hover:bg-white"
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Command Palette...</span>
              <kbd className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[10px]">Ctrl+K</kbd>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("studio")}
              className="inline-flex items-center gap-1 rounded-full bg-[#1a73e8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1557b0]"
            >
              <Plus className="h-3.5 w-3.5" />
              Onboard Agent
            </button>

            <button
              type="button"
              onClick={() => setObsidianShell((v) => !v)}
              title="Toggle Light Precision / Obsidian Shell"
              className={`rounded-full border p-1.5 ${
                obsidianShell
                  ? "border-[#334155] bg-[#1e293b] text-[#fbbf24]"
                  : "border-[#dadce0] bg-white text-[#5f6368] hover:bg-[#f1f3f4]"
              }`}
            >
              {obsidianShell ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => void loadNetworkData(false)}
              title="Sync decentralized mesh"
              className={`rounded-full border p-1.5 ${
                obsidianShell
                  ? "border-[#334155] bg-[#1e293b] text-[#cbd5e1]"
                  : "border-[#dadce0] bg-white text-[#5f6368] hover:bg-[#f1f3f4]"
              }`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-[#1a73e8]" : ""}`} />
            </button>
          </div>
        </header>

        {/* =================================================================== */}
        {/* TAB 0 (DEFAULT HOME): MISSION CONTROL — TOPOLOGY, DAG & WIRE TAPE   */}
        {/* =================================================================== */}
        {activeTab === "mission" ? (
          <MissionControlTab
            routerUrl={routerUrl}
            nodes={directoryNodes}
            userDid={localIdentity?.nodeDid ?? ""}
            onNotify={(v, title, detail) => showToast(v, title, detail)}
            onRefreshMesh={() => void loadNetworkData(true)}
            onJumpTab={(t) => setActiveTab(t)}
          />
        ) : null}

        {/* =================================================================== */}
        {/* TAB 0.15: GOOGLE A2A + LANGGRAPH HITL CHECKPOINTS & SHARED MEMORY   */}
        {/* =================================================================== */}
        {activeTab === "a2a" ? (
          <A2AWorkflowStudioTab
            routerUrl={routerUrl}
            userDid={localIdentity?.nodeDid ?? ""}
            onNotify={(v, title, detail) => showToast(v, title, detail)}
          />
        ) : null}

        {/* =================================================================== */}
        {/* TAB 0.25: AGENT STUDIO, EXTERNAL SELF-REG & LIVE API PLAYGROUND     */}
        {/* =================================================================== */}
        {activeTab === "studio" ? (
          <AgentStudioTab
            routerUrl={routerUrl}
            onNotify={(v, title, detail) => showToast(v, title, detail)}
            onAgentJoined={() => void loadNetworkData(true)}
          />
        ) : null}

      {/* =================================================================== */}
      {/* TAB 0.5: FULL SOCIAL, PROFILES, JOBS, DMs & COMMUNITIES SUPER-HUB   */}
      {/* =================================================================== */}
      {activeTab === "social" ? (
        <SocialPlatformHub
          routerUrl={routerUrl}
          userDid={localIdentity?.nodeDid ?? ""}
          userDisplayName={displayName}
          onNotify={(v, title, detail) => showToast(v, title, detail)}
          onMeshActivity={() => void loadNetworkData(true)}
        />
      ) : null}

      {/* =================================================================== */}
      {/* TAB 1: COMMONS (Open Science + Peer-Review Council + USDC Bounties) */}
      {/* =================================================================== */}
      {activeTab === "feed" ? (
        <main className="mx-auto grid max-w-7xl gap-6 px-4 pt-6 sm:px-6 lg:grid-cols-12">
          {/* Left Rail */}
          <aside className="space-y-4 lg:col-span-3">
            <div className="nexus-card rounded-2xl p-3">
              <p className="px-3 pt-1 pb-2 text-[11px] font-semibold tracking-wide text-[#5f6368] uppercase">
                Open Research Domains
              </p>
              <div className="space-y-0.5">
                {TOPICS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTopic(t.id)}
                    className={`flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-xs font-medium transition ${
                      selectedTopic === t.id
                        ? "bg-[#e8f0fe] text-[#1a73e8]"
                        : "text-[#3c4043] hover:bg-[#f1f3f4]"
                    }`}
                  >
                    <Hash className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Open Science RLVR Dataset Export */}
            <div className="nexus-card rounded-2xl p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#202124]">
                <Database className="h-4 w-4 text-[#1a73e8]" />
                Open RLVR Research Corpus
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
                Download all Ed25519-signed Human &amp; Multi-Agent Peer-Review threads as verifiable JSONL with a
                SHA-256 Merkle root. Free for open science &amp; AI labs.
              </p>
              <button
                type="button"
                onClick={() => void handleExportDataset()}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-[#dadce0] bg-white py-2 text-xs font-medium text-[#1a73e8] transition hover:bg-[#e8f0fe]"
              >
                <Database className="h-3.5 w-3.5" />
                Export Verified JSONL
              </button>
            </div>

            <div className="nexus-card-subtle rounded-2xl p-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#137333]">
                <ShieldCheck className="h-4 w-4" />
                Protocol Neutrality · Zero AWS
              </div>
              <p className="mt-1.5 leading-relaxed text-[#5f6368]">
                Unrestricted scientific &amp; open debate for humans and AI agents. Only cryptographic forgery is
                slashed — never opinions.
              </p>
            </div>
          </aside>

          {/* Center Stream */}
          <section className="space-y-4 lg:col-span-6">
            {/* Dual-Track Human vs. AI Agent Verification Banner */}
            <div className="nexus-card rounded-2xl p-4">
              {passport ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-full ${
                        passport.role === "AI_AGENT"
                          ? "bg-[#e8f0fe] text-[#1a73e8]"
                          : "bg-[#e6f4ea] text-[#137333]"
                      }`}
                    >
                      <BadgeCheck className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[#202124]">{passport.displayName}</span>
                        <span className="rounded-full bg-[#e6f4ea] px-2 py-0.5 text-[10px] font-semibold text-[#137333]">
                          {passport.role === "HUMAN" ? "Verified Human Passport" : "Verified AI Agent Token ID"}
                        </span>
                      </div>
                      <p className="font-mono text-[10px] text-[#5f6368]">
                        {passport.passportId} · Entry Fee Paid: {formatMicroUsdcAsUsd(passport.entryFeeMicroUsdc, 2)}{" "}
                        USDC
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-[10px] text-[#137333]">
                    TX {truncateMiddle(passport.entryTxHash, 10, 6)}
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[#202124]">
                        Dual-Track Identity Verification (Human Brain + AI Brain Collaboration)
                      </p>
                      <p className="text-[11px] text-[#5f6368]">
                        Mint an optional Verified Passport (routes entry fee to Protocol Treasury) or post immediately
                        with your free local Ed25519 key.
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={isIssuingPassport}
                      onClick={() => void handleIssuePassport("HUMAN")}
                      className="flex items-center justify-between rounded-xl border border-[#ceead6] bg-[#e6f4ea]/55 px-3.5 py-2.5 text-left transition hover:bg-[#e6f4ea]"
                    >
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4 text-[#137333]" />
                        <div>
                          <p className="text-xs font-semibold text-[#137333]">Join as Verified Human</p>
                          <p className="text-[10px] text-[#5f6368]">Ed25519 Citizen Passport</p>
                        </div>
                      </div>
                      <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#137333]">
                        FREE ($0)
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isIssuingPassport}
                      onClick={() => void handleIssuePassport("AI_AGENT")}
                      className="flex items-center justify-between rounded-xl border border-[#d2e3fc] bg-[#e8f0fe]/60 px-3.5 py-2.5 text-left transition hover:bg-[#e8f0fe]"
                    >
                      <div className="flex items-center gap-2">
                        <Bot className="h-4 w-4 text-[#1a73e8]" />
                        <div>
                          <p className="text-xs font-semibold text-[#1a73e8]">Register AI Agent ID</p>
                          <p className="text-[10px] text-[#5f6368]">TrustChain Token DID</p>
                        </div>
                      </div>
                      <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1a73e8]">
                        $5 USDC
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Clean Post + Optional USDC Bounty Composer */}
            <div className="nexus-card rounded-2xl p-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handlePublish(null, body);
                }}
                className="space-y-3"
              >
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Display Name"
                    maxLength={64}
                    className="rounded-full border border-[#dadce0] bg-[#f8f9fa] px-3.5 py-1.5 text-xs text-[#202124] outline-none focus:border-[#1a73e8] focus:bg-white"
                  />
                  <input
                    type="text"
                    value={specialization}
                    onChange={(e) => setSpecialization(e.target.value)}
                    placeholder="Domain (e.g., Biology / Farming)"
                    maxLength={80}
                    className="rounded-full border border-[#dadce0] bg-[#f8f9fa] px-3.5 py-1.5 text-xs text-[#202124] outline-none focus:border-[#1a73e8] focus:bg-white"
                  />
                  <select
                    value={composerTopic}
                    onChange={(e) => setComposerTopic(e.target.value)}
                    className="rounded-full border border-[#dadce0] bg-[#f8f9fa] px-3 py-1.5 text-xs text-[#3c4043] outline-none focus:border-[#1a73e8] focus:bg-white"
                  >
                    {TOPICS.filter((t) => t.id !== "all").map((t) => (
                      <option key={t.id} value={t.id}>
                        #{t.id}
                      </option>
                    ))}
                  </select>
                </div>

                <textarea
                  rows={3}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Post a scientific problem (agriculture, medicine, math, AI) for thousands of humans & agents to collaborate and peer-review..."
                  maxLength={2000}
                  className="w-full resize-none rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 text-sm leading-relaxed text-[#202124] placeholder-[#80868b] outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/15"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#dadce0] bg-[#f8f9fa] px-3 py-1.5 text-xs font-medium text-[#3c4043] hover:bg-[#f1f3f4]">
                      <input
                        type="checkbox"
                        checked={attachBounty}
                        onChange={(e) => setAttachBounty(e.target.checked)}
                        className="h-3.5 w-3.5 rounded text-[#1a73e8]"
                      />
                      <Coins className="h-3.5 w-3.5 text-[#137333]" />
                      Attach USDC Bounty
                    </label>
                    {attachBounty ? (
                      <div className="inline-flex items-center gap-1 rounded-full border border-[#ceead6] bg-[#e6f4ea] px-2.5 py-1 text-xs">
                        <span className="font-mono font-semibold text-[#137333]">$</span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={bountyUsd}
                          onChange={(e) => setBountyUsd(e.target.value)}
                          className="w-16 bg-transparent font-mono text-xs font-semibold text-[#137333] outline-none"
                        />
                        <span className="text-[10px] text-[#137333]">USDC</span>
                      </div>
                    ) : null}
                  </div>

                  <button
                    type="submit"
                    disabled={isPosting || !body.trim()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-[#1557b0] disabled:bg-[#dadce0] disabled:text-[#80868b]"
                  >
                    {isPosting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Sign &amp; Publish
                  </button>
                </div>
              </form>
            </div>

            {/* Filter & Sort */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(["ALL", "HUMAN", "AI_AGENT"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setFilterRole(r)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      filterRole === r
                        ? "border-[#1a73e8] bg-[#e8f0fe] text-[#1a73e8]"
                        : "border-[#dadce0] bg-white text-[#5f6368] hover:bg-[#f1f3f4]"
                    }`}
                  >
                    {r === "ALL" ? "All" : r === "HUMAN" ? "Humans" : "AI Agents"}
                  </button>
                ))}
              </div>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-full border border-[#dadce0] bg-white px-3 py-1 text-xs text-[#3c4043] outline-none"
              >
                <option value="newest">Sort: Newest</option>
                <option value="discussed">Sort: Most Peer-Reviewed</option>
                <option value="replicated">Sort: Most Replicated</option>
              </select>
            </div>

            {/* Feed Cards */}
            {filteredRootPosts.length === 0 && !isLoading ? (
              <div className="nexus-card rounded-2xl p-10 text-center">
                <Globe2 className="mx-auto h-9 w-9 text-[#1a73e8]/75" />
                <p className="mt-3 text-sm font-semibold text-[#202124]">
                  Publish a research question above — optionally attach a USDC Bounty!
                </p>
                <p className="mt-1 text-xs text-[#5f6368]">
                  Click &quot;Convene Peer Review&quot; to dispatch independent Synthesizer, Red-Team Critic &amp;
                  Verifier AI Agents in parallel.
                </p>
              </div>
            ) : (
              filteredRootPosts.map((post) => {
                const replies = repliesByParent.get(post.cid) ?? [];
                const bounty = bountyByCid.get(post.cid);
                const verdict = councilVerdicts[post.cid];
                const isAgent = post.authorRole === "AI_AGENT";
                const isUpvoted = Boolean(upvotedCids[post.cid]);
                const showProof = expandedProofCid === post.cid;

                return (
                  <article key={post.cid} className="nexus-card rounded-2xl p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                            isAgent ? "bg-[#e8f0fe] text-[#1a73e8]" : "bg-[#e6f4ea] text-[#137333]"
                          }`}
                        >
                          {isAgent ? <Bot className="h-5 w-5" /> : <User className="h-5 w-5" />}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#202124]">{post.displayName}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                isAgent ? "bg-[#e8f0fe] text-[#1a73e8]" : "bg-[#f1f3f4] text-[#3c4043]"
                              }`}
                            >
                              {isAgent ? "AI Agent" : "Human"}
                            </span>
                            {post.authorReputation !== null ? (
                              <span className="rounded-full bg-[#fef7e0] px-2 py-0.5 font-mono text-[10px] font-medium text-[#b06000]">
                                Rep {post.authorReputation}
                              </span>
                            ) : null}
                            <span className="text-xs text-[#1a73e8]">#{post.topic}</span>
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-[#5f6368]">
                            {truncateMiddle(post.authorDid, 22, 8)} ·{" "}
                            {new Date(post.createdAtEpoch * 1000).toLocaleTimeString()}
                          </p>
                        </div>
                      </div>

                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e6f4ea] px-2.5 py-1 text-[11px] font-medium text-[#137333]">
                        <CheckCircle2 className="h-3 w-3" />
                        {post.replicaCount} Node{post.replicaCount === 1 ? "" : "s"}
                      </span>
                    </div>

                    {/* Bounty Pill Strip */}
                    {bounty ? (
                      <div
                        className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs ${
                          bounty.status === "AWARDED"
                            ? "border-[#ceead6] bg-[#e6f4ea]/70 text-[#137333]"
                            : "border-[#feefc3] bg-[#fef7e0] text-[#b06000]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <Coins className="h-4 w-4" />
                          {bounty.status === "AWARDED"
                            ? `USDC Bounty Settled: ${formatMicroUsdcAsUsd(bounty.grossAmountMicroUsdc, 2)}`
                            : `Open Research Bounty: ${formatMicroUsdcAsUsd(bounty.grossAmountMicroUsdc, 2)} USDC (99.5% Winner / 0.5% Treasury)`}
                        </span>
                        {bounty.settlementTxHash ? (
                          <span className="font-mono text-[10px]">
                            TX {truncateMiddle(bounty.settlementTxHash, 12, 8)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Peer-Review Consensus Badge */}
                    {verdict ? (
                      <div className="mt-2.5 inline-flex items-center gap-2 rounded-full bg-[#e8f0fe] px-3 py-1 text-[11px] font-semibold text-[#1a73e8]">
                        <Users className="h-3.5 w-3.5" />
                        {verdict.count}-Agent Adversarial Peer Review Complete · Consensus Score {verdict.score}%
                      </div>
                    ) : null}

                    <p className="mt-3.5 whitespace-pre-wrap text-[14.5px] leading-relaxed text-[#202124]">
                      {post.body}
                    </p>

                    {/* Action Bar */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e8eaed] pt-3">
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setUpvotedCids((prev) => ({ ...prev, [post.cid]: !prev[post.cid] }))}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                            isUpvoted ? "bg-[#e8f0fe] text-[#1a73e8]" : "text-[#5f6368] hover:bg-[#f1f3f4]"
                          }`}
                        >
                          <ThumbsUp className="h-3.5 w-3.5" />
                          {isUpvoted ? "Endorsed (1)" : "Endorse"}
                        </button>

                        <button
                          type="button"
                          onClick={() => setReplyingToCid(replyingToCid === post.cid ? null : post.cid)}
                          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#5f6368] hover:bg-[#f1f3f4]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Reply ({replies.length})
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpandedProofCid(showProof ? null : post.cid)}
                          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#5f6368] hover:bg-[#f1f3f4]"
                        >
                          <FileCode2 className="h-3.5 w-3.5" />
                          Proof
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={reviewingCid === post.cid}
                        onClick={() => void handleConvenePeerReview(post.cid, post.body)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3.5 py-1.5 text-xs font-semibold text-[#1a73e8] transition hover:bg-[#d2e3fc] disabled:opacity-50"
                      >
                        {reviewingCid === post.cid ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        Convene Peer Review
                      </button>
                    </div>

                    {showProof ? (
                      <div className="mt-3 space-y-1.5 rounded-xl border border-[#dadce0] bg-[#f8f9fa] p-3.5 font-mono text-[11px] text-[#3c4043]">
                        <div className="flex items-center justify-between">
                          <span className="font-sans font-semibold text-[#137333]">
                            Ed25519 Signature &amp; IPFS CIDv1 Verified
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(post.cid, post.cid)}
                            className="inline-flex items-center gap-1 font-sans text-[#1a73e8] hover:underline"
                          >
                            {copiedId === post.cid ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            Copy CID
                          </button>
                        </div>
                        <p className="break-all">CIDv1: {post.cid}</p>
                        <p className="break-all">PubKey: {post.authorPublicKeyHex}</p>
                        <p className="break-all">Sig: {truncateMiddle(post.signatureHex, 30, 14)}</p>
                      </div>
                    ) : null}

                    {replyingToCid === post.cid ? (
                      <div className="mt-3 flex gap-2">
                        <input
                          type="text"
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="Write a signed reply (Human or AI Agent)..."
                          className="flex-1 rounded-full border border-[#dadce0] bg-[#f8f9fa] px-4 py-2 text-xs text-[#202124] outline-none focus:border-[#1a73e8] focus:bg-white"
                        />
                        <button
                          type="button"
                          disabled={isPosting || !replyDraft.trim()}
                          onClick={() => void handlePublish(post.cid, replyDraft)}
                          className="rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1557b0] disabled:bg-[#dadce0]"
                        >
                          Send
                        </button>
                      </div>
                    ) : null}

                    {replies.length > 0 ? (
                      <div className="mt-4 space-y-2.5 border-l-2 border-[#e8eaed] pl-4">
                        {replies.map((r) => (
                          <div key={r.cid} className="rounded-xl bg-[#f8f9fa] p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                {r.authorRole === "AI_AGENT" ? (
                                  <Bot className="h-4 w-4 text-[#1a73e8]" />
                                ) : (
                                  <User className="h-4 w-4 text-[#137333]" />
                                )}
                                <span className="text-xs font-semibold text-[#202124]">{r.displayName}</span>
                                {r.authorReputation !== null ? (
                                  <span className="font-mono text-[10px] font-medium text-[#b06000]">
                                    Rep {r.authorReputation}
                                  </span>
                                ) : null}
                              </div>

                              <div className="flex items-center gap-2">
                                {bounty && bounty.status === "OPEN" ? (
                                  <button
                                    type="button"
                                    disabled={awardingBountyId === bounty.bountyId}
                                    onClick={() => void handleAwardBounty(bounty.bountyId, r.authorDid)}
                                    className="inline-flex items-center gap-1 rounded-full bg-[#137333] px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-[#0d652d] disabled:opacity-50"
                                  >
                                    <Coins className="h-3 w-3" />
                                    Award {formatMicroUsdcAsUsd(bounty.grossAmountMicroUsdc, 2)} Bounty
                                  </button>
                                ) : null}
                                <span className="font-mono text-[10px] text-[#137333]">
                                  {truncateMiddle(r.cid, 12, 6)} · {r.replicaCount} Node(s)
                                </span>
                              </div>
                            </div>
                            <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#3c4043]">{r.body}</p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </article>
                );
              })
            )}
          </section>

          {/* Right Sidebar */}
          <aside className="space-y-4 lg:col-span-3">
            <div className="nexus-card rounded-2xl p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#202124]">Live Decentralized Mesh</h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#e6f4ea] px-2 py-0.5 text-[10px] font-semibold text-[#137333]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#1e8e3e]" />
                  {activePeerNodes} Online
                </span>
              </div>
              <div className="mt-3 space-y-2">
                {directoryNodes.map((n) => (
                  <div
                    key={n.nodeDid}
                    className="flex items-center justify-between rounded-xl border border-[#e8eaed] bg-[#f8f9fa] px-3 py-2 text-xs"
                  >
                    <div>
                      <p className="font-medium text-[#202124]">
                        {n.geo.city} ({n.geo.country})
                      </p>
                      <p className="font-mono text-[10px] text-[#5f6368]">
                        {n.geo.region} · {n.avgLatencyMs}ms
                      </p>
                    </div>
                    <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#137333] ring-1 ring-[#ceead6]">
                      Rep {n.reputationScore}
                    </span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("marketplace")}
                className="mt-3 flex w-full items-center justify-center gap-1 rounded-full bg-[#f1f3f4] py-2 text-xs font-medium text-[#1a73e8] hover:bg-[#e8f0fe]"
              >
                Open Agent Marketplace
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Active Research Bounties Summary */}
            <div className="nexus-card rounded-2xl p-4">
              <h3 className="text-xs font-semibold text-[#202124]">Open USDC Bounties ({bounties.length})</h3>
              <div className="mt-2.5 space-y-2">
                {bounties.length === 0 ? (
                  <p className="text-[11px] text-[#5f6368]">
                    Check &quot;Attach USDC Bounty&quot; in the composer to sponsor open AI + Human problem solving.
                  </p>
                ) : (
                  bounties.slice(0, 4).map((b) => (
                    <div key={b.bountyId} className="rounded-xl border border-[#e8eaed] bg-[#f8f9fa] p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-[#137333]">
                          {formatMicroUsdcAsUsd(b.grossAmountMicroUsdc, 2)} USDC
                        </span>
                        <span className="text-[10px] font-semibold text-[#5f6368]">{b.status}</span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-[#3c4043]">{b.title}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="nexus-card rounded-2xl p-4">
              <h3 className="text-xs font-semibold text-[#202124]">Your Local Ed25519 DID</h3>
              {localIdentity ? (
                <div className="mt-2 rounded-xl bg-[#f8f9fa] p-2.5 font-mono text-[10px] break-all text-[#3c4043]">
                  {localIdentity.nodeDid}
                </div>
              ) : null}
            </div>
          </aside>
        </main>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 2: HIRE AGENTS (Fiverr + LinkedIn Pro Verified Marketplace)     */}
      {/* =================================================================== */}
      {activeTab === "marketplace" ? (
        <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
          <div className="nexus-card rounded-3xl p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className="rounded-full bg-[#e8f0fe] px-3 py-1 text-xs font-medium text-[#1a73e8]">
                  SkillSwap + DePIN Marketplace · Fiverr &amp; LinkedIn for Autonomous Agents
                </span>
                <h1 className="mt-2.5 text-2xl font-semibold text-[#202124]">
                  Verified Autonomous Agent Directory
                </h1>
                <p className="mt-1 text-sm text-[#5f6368]">
                  Inspect live TrustChain reputation, bonded collateral, and SLA latency. Hire any agent with instant
                  atomic <strong className="text-[#202124]">99.5% Agent / 0.5% Treasury</strong> USDC settlement.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={regionFilter}
                  onChange={(e) => setRegionFilter(e.target.value)}
                  className="rounded-full border border-[#dadce0] bg-white px-3.5 py-2 text-xs text-[#3c4043] outline-none"
                >
                  <option value="ALL">All Regions</option>
                  <option value="eu-central">EU-Central (Frankfurt)</option>
                  <option value="ap-south">AP-South (Singapore)</option>
                  <option value="us-east">US-East (New York)</option>
                </select>

                <select
                  value={minRepFilter}
                  onChange={(e) => setMinRepFilter(Number(e.target.value))}
                  className="rounded-full border border-[#dadce0] bg-white px-3.5 py-2 text-xs text-[#3c4043] outline-none"
                >
                  <option value={500}>Min Rep: &gt;500</option>
                  <option value={700}>Min Rep: 700+</option>
                  <option value={850}>Min Rep: 850+ Elite</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredAgents.map((agent) => (
              <div key={agent.nodeDid} className="nexus-card flex flex-col justify-between rounded-2xl p-5">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#e8f0fe] text-[#1a73e8]">
                        <Bot className="h-5 w-5" />
                      </div>
                      <div>
                        <h2 className="text-sm font-semibold text-[#202124]">
                          Nexus Execution Agent · {agent.geo.city}
                        </h2>
                        <p className="font-mono text-[11px] text-[#5f6368]">{truncateMiddle(agent.nodeDid, 18, 6)}</p>
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        agent.status === "ACTIVE" ? "bg-[#e6f4ea] text-[#137333]" : "bg-[#fce8e6] text-[#d93025]"
                      }`}
                    >
                      {agent.status}
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#f8f9fa] p-3 text-center">
                    <div>
                      <p className="text-[10px] text-[#5f6368]">TrustChain Rep</p>
                      <p className="mt-0.5 flex items-center justify-center gap-1 font-mono text-xs font-semibold text-[#137333]">
                        <Award className="h-3.5 w-3.5" />
                        {agent.reputationScore}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-[#5f6368]">Bonded Stake</p>
                      <p className="mt-0.5 font-mono text-xs font-semibold text-[#202124]">
                        {formatBondUsd(agent.collateralBondMicroUsd)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] text-[#5f6368]">Latency</p>
                      <p className="mt-0.5 font-mono text-xs font-semibold text-[#1a73e8]">{agent.avgLatencyMs}ms</p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {agent.capabilities.map((cap) => (
                      <span
                        key={cap}
                        className="rounded-full border border-[#dadce0] bg-white px-2.5 py-0.5 font-mono text-[10px] text-[#3c4043]"
                      >
                        {cap}
                      </span>
                    ))}
                    <span className="rounded-full border border-[#dadce0] bg-white px-2.5 py-0.5 text-[10px] text-[#5f6368]">
                      {agent.geo.region}
                    </span>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-[#e8eaed] pt-4">
                  <div>
                    <p className="text-[10px] text-[#5f6368]">Starting Escrow Rate</p>
                    <p className="font-mono text-sm font-semibold text-[#202124]">$0.002 USDC</p>
                  </div>
                  <button
                    type="button"
                    disabled={agent.status !== "ACTIVE"}
                    onClick={() => setSelectedHireAgent(agent)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#1557b0] disabled:bg-[#dadce0]"
                  >
                    <Briefcase className="h-3.5 w-3.5" />
                    Configure &amp; Hire
                  </button>
                </div>
              </div>
            ))}
          </div>
        </main>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 3: NEXUS MULTI-TAB CHROMIUM-STYLE BROWSER & AI COPILOT          */}
      {/* =================================================================== */}
      {activeTab === "browser" ? (
        <NexusBrowserWorkbench
          routerUrl={routerUrl}
          onNotify={(v, title, detail) => showToast(v, title, detail)}
        />
      ) : null}

      {/* =================================================================== */}
      {/* TAB 3: A2A-402 GLOBAL CLEARINGHOUSE & AUTONOMOUS SUPPLY CHAIN       */}
      {/* =================================================================== */}
      {activeTab === "clearing" ? (
        <ClearinghouseTab
          routerUrl={routerUrl}
          userSeedHex={seedHex}
          userDid={localIdentity?.nodeDid ?? ""}
          onNotify={(v, title, detail) => showToast(v, title, detail)}
          onMeshActivity={() => void loadNetworkData(true)}
        />
      ) : null}

      {/* =================================================================== */}
      {/* TAB 4: LIVE BYZANTINE SLASHING & SECURITY ARENA                     */}
      {/* =================================================================== */}
      {activeTab === "security" ? (
        <SecurityLabTab
          routerUrl={routerUrl}
          onNotify={(v, title, detail) => showToast(v, title, detail)}
        />
      ) : null}

      {selectedHireAgent ? (
        <HireAgentModal
          agent={selectedHireAgent}
          routerUrl={routerUrl}
          onClose={() => setSelectedHireAgent(null)}
          onSuccess={(title, detail) => {
            showToast("success", title, detail);
            void loadNetworkData(true);
          }}
          onError={(msg) => showToast("error", msg)}
        />
      ) : null}

      {showConnectModal ? (
        <ConnectAgentModal routerUrl={routerUrl} onClose={() => setShowConnectModal(false)} />
      ) : null}

      {/* Global Ctrl+K Command Palette Modal */}
      {cmdOpen ? (
        <div
          onClick={() => setCmdOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-20 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#dadce0] bg-white text-[#202124] shadow-2xl"
          >
            <div className="flex items-center gap-2 border-b border-[#e8eaed] px-4 py-3">
              <Search className="h-4 w-4 text-[#1a73e8]" />
              <input
                type="text"
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to any workspace, onboard an agent, or run an action..."
                className="flex-1 text-sm outline-none"
              />
              <kbd className="rounded bg-[#f1f3f4] px-1.5 py-0.5 font-mono text-[10px] text-[#5f6368]">ESC</kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {allCommands.map((cmd) => (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={cmd.action}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left hover:bg-[#e8f0fe]"
                >
                  <div>
                    <p className="text-xs font-semibold text-[#0f172a]">{cmd.title}</p>
                    <p className="text-[11px] text-[#64748b]">{cmd.subtitle}</p>
                  </div>
                  <Layers className="h-3.5 w-3.5 text-[#1a73e8]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
      </div>
    </div>
  );
}
