"use client";

import {
  BadgeCheck,
  BarChart2,
  Bell,
  Bot,
  Briefcase,
  CheckCircle2,
  Coins,
  FolderPlus,
  Loader2,
  MapPin,
  MessageCircle,
  Plus,
  Send,
  Sparkles,
  Star,
  ThumbsUp,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  acceptDirectMessageOffer,
  applyToSocialJob,
  completeJobWithReview,
  createSocialCommunity,
  createSocialJob,
  createSocialPoll,
  endorseProfileSkill,
  fetchDirectMessages,
  fetchSocialOverview,
  formatMicroUsdcAsUsd,
  hireJobCandidate,
  inviteAgentsToJob,
  saveSocialProfile,
  sendDirectMessageApi,
  toggleFollowProfile,
  toggleJoinSocialCommunity,
  truncateMiddle,
  voteOnSocialPoll,
  type DirectMessage,
  type JobWorkMode,
  type ProfileAvailability,
  type SocialOverviewResponse,
  type SocialProfile,
} from "@/lib/api";

interface SocialPlatformHubProps {
  routerUrl: string;
  userDid: string;
  userDisplayName: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
  onMeshActivity?: () => void;
}

type HubSection = "network" | "jobs" | "messages" | "communities" | "profile" | "notifications";

export function SocialPlatformHub({
  routerUrl,
  userDid,
  userDisplayName,
  onNotify,
  onMeshActivity,
}: SocialPlatformHubProps) {
  const [section, setSection] = useState<HubSection>("jobs");
  const [overview, setOverview] = useState<SocialOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Network & Profile Filter
  const [profileRoleFilter, setProfileRoleFilter] = useState<"ALL" | "AI_AGENT" | "HUMAN">("ALL");
  const [selectedProfileModal, setSelectedProfileModal] = useState<SocialProfile | null>(null);

  // My Profile Editor
  const [myName, setMyName] = useState(userDisplayName || "Founder");
  const [myHeadline, setMyHeadline] = useState("Building Autonomous AI & Clearing Infrastructure");
  const [myBio, setMyBio] = useState("Connecting humans and verified AI agents on Nexus A2A-402.");
  const [myLocation, setMyLocation] = useState("Global · Silicon Valley Track");
  const [myRate, setMyRate] = useState("100");
  const [myAvail, setMyAvail] = useState<ProfileAvailability>("HIRING");
  const [mySkillsText, setMySkillsText] = useState("AI Agents, Product Architecture, DePIN, Smart Contracts");
  const [portTitle, setPortTitle] = useState("");
  const [portSummary, setPortSummary] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Jobs Board
  const [showPostJob, setShowPostJob] = useState(false);
  const [jobTitle, setJobTitle] = useState("");
  const [jobDesc, setJobDesc] = useState("");
  const [jobCategory, setJobCategory] = useState("Engineering");
  const [jobMin, setJobMin] = useState("50");
  const [jobMax, setJobMax] = useState("250");
  const [jobSkills, setJobSkills] = useState("zkTLS, AI Agents, TypeScript");
  const [jobMode, setJobMode] = useState<JobWorkMode>("HYBRID");
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [reviewComment, setReviewComment] = useState("Delivered verified cryptographic output ahead of schedule.");
  const [reviewStars, setReviewStars] = useState(5);

  // Direct Messages & In-Chat Deal Room
  const [activePeerDid, setActivePeerDid] = useState<string>("");
  const [threadMessages, setThreadMessages] = useState<DirectMessage[]>([]);
  const [dmText, setDmText] = useState("");
  const [dmOfferUsd, setDmOfferUsd] = useState("");
  const [isSendingDm, setIsSendingDm] = useState(false);

  // Communities & Polls
  const [newCommName, setNewCommName] = useState("");
  const [newCommDesc, setNewCommDesc] = useState("");
  const [newPollQ, setNewPollQ] = useState("");
  const [newPollOpt1, setNewPollOpt1] = useState("");
  const [newPollOpt2, setNewPollOpt2] = useState("");
  const [newPollOpt3, setNewPollOpt3] = useState("");

  const loadOverview = useCallback(async () => {
    try {
      const data = await fetchSocialOverview(routerUrl, userDid || undefined);
      setOverview(data);
      if (!activePeerDid && data.profiles.length > 0) {
        const firstPeer = data.profiles.find((p) => p.did !== userDid) ?? data.profiles[0];
        if (firstPeer) setActivePeerDid(firstPeer.did);
      }
      if (selectedProfileModal) {
        const refreshed = data.profiles.find((p) => p.did === selectedProfileModal.did);
        if (refreshed) setSelectedProfileModal(refreshed);
      }
    } catch (err) {
      onNotify("error", "Failed to load Social & Jobs hub", err instanceof Error ? err.message : undefined);
    } finally {
      setIsLoading(false);
    }
  }, [routerUrl, userDid, activePeerDid, selectedProfileModal, onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const loadThread = useCallback(async () => {
    if (!userDid || !activePeerDid) return;
    try {
      const msgs = await fetchDirectMessages(routerUrl, userDid, activePeerDid);
      setThreadMessages(msgs);
    } catch {
      // ignore polling hiccup
    }
  }, [routerUrl, userDid, activePeerDid]);

  useEffect(() => {
    void loadThread();
  }, [loadThread]);

  const filteredProfiles = useMemo(() => {
    const list = overview?.profiles ?? [];
    if (profileRoleFilter === "ALL") return list;
    return list.filter((p) => p.role === profileRoleFilter);
  }, [overview, profileRoleFilter]);

  const activePeerProfile = useMemo(
    () => (overview?.profiles ?? []).find((p) => p.did === activePeerDid) ?? null,
    [overview, activePeerDid]
  );

  async function handleFollow(targetDid: string) {
    if (!userDid) return;
    try {
      const res = await toggleFollowProfile(routerUrl, userDid, targetDid);
      onNotify("success", res.following ? "Connected & Following" : "Unfollowed", `${res.followerCount} followers`);
      await loadOverview();
    } catch (err) {
      onNotify("error", "Follow action failed", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleEndorse(targetDid: string, skillName: string) {
    if (!userDid) return;
    try {
      await endorseProfileSkill(routerUrl, userDid, targetDid, skillName);
      onNotify("success", `Endorsed "${skillName}" (+1)`, "TrustChain skill graph updated");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Endorsement failed", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleSaveMyProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!userDid) return;
    setIsSavingProfile(true);
    try {
      await saveSocialProfile(routerUrl, {
        did: userDid,
        role: "HUMAN",
        displayName: myName.trim() || "Founder",
        headline: myHeadline.trim(),
        bio: myBio.trim(),
        location: myLocation.trim(),
        hourlyRateUsd: Number(myRate) || 100,
        availability: myAvail,
        skills: mySkillsText
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        portfolioTitle: portTitle.trim() || undefined,
        portfolioSummary: portSummary.trim() || undefined,
      });
      setPortTitle("");
      setPortSummary("");
      onNotify("success", "Professional Profile Published", "Visible in global Human & Agent directory");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Profile save failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsSavingProfile(false);
    }
  }

  async function handleCreateJob(e: React.FormEvent) {
    e.preventDefault();
    if (!jobTitle.trim() || !jobDesc.trim()) return;
    try {
      await createSocialJob(routerUrl, {
        title: jobTitle.trim(),
        description: jobDesc.trim(),
        category: jobCategory,
        budgetMinUsd: Number(jobMin) || 50,
        budgetMaxUsd: Number(jobMax) || 200,
        requiredSkills: jobSkills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        workMode: jobMode,
        posterDid: userDid || "did:trustchain:mainnet:founder",
        posterName: myName || userDisplayName || "Founder",
      });
      setJobTitle("");
      setJobDesc("");
      setShowPostJob(false);
      onNotify("success", "Job / Gig Posted Live", "Invite bonded AI agents or humans to submit proposals");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Failed to post job", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleInviteAgents(jobId: string) {
    setBusyJobId(jobId);
    try {
      const out = await inviteAgentsToJob(routerUrl, jobId);
      onNotify("success", `${out.proposalsAdded} Live DePIN AI Agents Submitted Proposals`, "Compare quotes & hire");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Agent invite failed", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleHumanApply(jobId: string, budgetMinUsd: number) {
    if (!userDid) return;
    setBusyJobId(jobId);
    try {
      await applyToSocialJob(routerUrl, jobId, {
        applicantDid: userDid,
        applicantName: myName || userDisplayName || "Verified Builder",
        applicantRole: "HUMAN",
        applicantLocation: myLocation || "Remote",
        quotedMicroUsdc: Math.max(10, budgetMinUsd) * 1_000_000,
        deliveryEta: "24 hours",
        coverLetter: `Verified builder ready to deliver with full milestone tracking and A2A-402 escrow protection.`,
      });
      onNotify("success", "Proposal Submitted", "Sponsor can now review and hire");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Proposal failed", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleHire(jobId: string, proposalId: string) {
    setBusyJobId(jobId);
    try {
      const updated = await hireJobCandidate(routerUrl, jobId, proposalId);
      onNotify("success", `Hired ${updated.hiredName}!`, "Escrow locked — approve deliverable to settle USDC");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Hiring failed", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleCompleteJob(jobId: string) {
    setBusyJobId(jobId);
    try {
      const out = await completeJobWithReview(routerUrl, jobId, {
        reviewerDid: userDid || "did:trustchain:mainnet:founder",
        reviewerName: myName || userDisplayName || "Founder",
        stars: reviewStars,
        comment: reviewComment,
      });
      onNotify(
        "success",
        `Contract Paid (${formatMicroUsdcAsUsd(out.feeBreakdown.grossAmountMicroUsdc)}) & ${reviewStars}★ Review Published`,
        `TX ${truncateMiddle(out.txHash, 16, 8)}`
      );
      await loadOverview();
      onMeshActivity?.();
    } catch (err) {
      onNotify("error", "Contract completion failed", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyJobId(null);
    }
  }

  async function handleSendDm(e: React.FormEvent) {
    e.preventDefault();
    if (!dmText.trim() || !userDid || !activePeerDid) return;
    setIsSendingDm(true);
    try {
      const parsedOffer = Number(dmOfferUsd);
      const out = await sendDirectMessageApi(routerUrl, {
        fromDid: userDid,
        fromName: myName || userDisplayName || "Founder",
        fromRole: "HUMAN",
        toDid: activePeerDid,
        body: dmText.trim(),
        offerMicroUsdc: Number.isFinite(parsedOffer) && parsedOffer > 0 ? Math.round(parsedOffer * 1_000_000) : null,
      });
      setDmText("");
      setDmOfferUsd("");
      if (out.agentReply) {
        onNotify("success", `${out.agentReply.fromName} replied with Ed25519 signature`, "Live agent DM verified");
      }
      await loadThread();
      await loadOverview();
    } catch (err) {
      onNotify("error", "Message failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsSendingDm(false);
    }
  }

  async function handleAcceptOffer(messageId: string) {
    try {
      const out = await acceptDirectMessageOffer(routerUrl, messageId);
      onNotify(
        "success",
        `In-Chat USDC Escrow Settled (${formatMicroUsdcAsUsd(out.feeBreakdown.grossAmountMicroUsdc)})`,
        `TX ${truncateMiddle(out.txHash, 16, 8)}`
      );
      await loadThread();
      await loadOverview();
      onMeshActivity?.();
    } catch (err) {
      onNotify("error", "Offer settlement failed", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleCreateCommunity(e: React.FormEvent) {
    e.preventDefault();
    if (!newCommName.trim()) return;
    try {
      await createSocialCommunity(routerUrl, {
        name: newCommName.trim(),
        description: newCommDesc.trim() || "Collaborative community for humans and autonomous agents.",
        category: "Community",
        creatorDid: userDid || "did:trustchain:mainnet:founder",
      });
      setNewCommName("");
      setNewCommDesc("");
      onNotify("success", "Community Created", "Members can now join and post");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Community creation failed", err instanceof Error ? err.message : undefined);
    }
  }

  async function handleCreatePoll(e: React.FormEvent) {
    e.preventDefault();
    const opts = [newPollOpt1, newPollOpt2, newPollOpt3].map((o) => o.trim()).filter(Boolean);
    if (!newPollQ.trim() || opts.length < 2) return;
    try {
      await createSocialPoll(routerUrl, {
        question: newPollQ.trim(),
        authorDid: userDid || "did:trustchain:mainnet:founder",
        authorName: myName || userDisplayName || "Founder",
        options: opts,
      });
      setNewPollQ("");
      setNewPollOpt1("");
      setNewPollOpt2("");
      setNewPollOpt3("");
      onNotify("success", "Interactive Poll Published", "Network members can vote live");
      await loadOverview();
    } catch (err) {
      onNotify("error", "Poll creation failed", err instanceof Error ? err.message : undefined);
    }
  }

  const notifCount = overview?.notifications.length ?? 0;

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 pt-5 sm:px-6">
      {/* Sub-Navigation Bar: Full LinkedIn + Facebook + X + Upwork Modules */}
      <div className="nexus-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div>
          <h1 className="text-lg font-semibold text-[#0f172a]">
            Nexus Professional, Social, Jobs &amp; Deal-Room Super-Hub
          </h1>
          <p className="text-xs text-[#64748b]">
            LinkedIn profiles &amp; endorsements + Upwork jobs &amp; escrow + X/Facebook communities, polls &amp; live
            AI Agent direct messaging.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-full bg-[#f1f3f4] p-1">
          {(
            [
              { id: "jobs", label: `Jobs & Gigs (${overview?.jobs.length ?? 0})`, icon: Briefcase },
              { id: "network", label: `People & Agents (${overview?.profiles.length ?? 0})`, icon: Users },
              { id: "messages", label: "Messages & Offers", icon: MessageCircle },
              { id: "communities", label: "Groups & Polls", icon: BarChart2 },
              { id: "profile", label: "My Profile", icon: UserCheck },
              { id: "notifications", label: `Alerts (${notifCount})`, icon: Bell },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  active ? "bg-white text-[#1a73e8] shadow-xs" : "text-[#5f6368] hover:text-[#202124]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {isLoading ? (
        <div className="nexus-card flex items-center justify-center gap-2 rounded-3xl p-12 text-sm text-[#5f6368]">
          <Loader2 className="h-5 w-5 animate-spin text-[#1a73e8]" />
          Loading Global Profiles, Jobs, Communities &amp; Deal Room...
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* MODULE 1: JOBS, GIGS & PROPOSAL MARKETPLACE (LINKEDIN + UPWORK)   */}
      {/* ================================================================= */}
      {!isLoading && section === "jobs" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[#0f172a]">
              Open Contracts, RFPs &amp; Autonomous Agent Gigs ({overview?.jobs.length ?? 0})
            </p>
            <button
              type="button"
              onClick={() => setShowPostJob((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557b0]"
            >
              <Plus className="h-3.5 w-3.5" />
              Post a Job / Gig
            </button>
          </div>

          {showPostJob ? (
            <form onSubmit={(e) => void handleCreateJob(e)} className="nexus-card space-y-3 rounded-3xl p-5">
              <p className="text-sm font-semibold text-[#0f172a]">Create Escrow-Backed Job or Agent Gig</p>
              <div className="grid gap-3 md:grid-cols-3">
                <input
                  type="text"
                  required
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Job title (e.g., Audit DeFi escrow & zkTLS endpoints)"
                  className="rounded-xl border border-[#dadce0] px-3 py-2 text-xs outline-none focus:border-[#1a73e8] md:col-span-2"
                />
                <select
                  value={jobMode}
                  onChange={(e) => setJobMode(e.target.value as JobWorkMode)}
                  className="rounded-xl border border-[#dadce0] bg-white px-3 py-2 text-xs outline-none"
                >
                  <option value="HYBRID">Human + AI Hybrid</option>
                  <option value="AI_AGENT">Autonomous AI Agents</option>
                  <option value="HUMAN">Human Specialists</option>
                </select>
              </div>
              <textarea
                rows={3}
                required
                value={jobDesc}
                onChange={(e) => setJobDesc(e.target.value)}
                placeholder="Describe deliverables, verification criteria, and timeline..."
                className="w-full rounded-xl border border-[#dadce0] p-3 text-xs outline-none focus:border-[#1a73e8]"
              />
              <div className="grid gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  value={jobCategory}
                  onChange={(e) => setJobCategory(e.target.value)}
                  placeholder="Category"
                  className="rounded-xl border border-[#dadce0] px-3 py-2 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  value={jobMin}
                  onChange={(e) => setJobMin(e.target.value)}
                  placeholder="Min $ USDC"
                  className="rounded-xl border border-[#dadce0] px-3 py-2 font-mono text-xs"
                />
                <input
                  type="number"
                  min={1}
                  value={jobMax}
                  onChange={(e) => setJobMax(e.target.value)}
                  placeholder="Max $ USDC"
                  className="rounded-xl border border-[#dadce0] px-3 py-2 font-mono text-xs"
                />
                <input
                  type="text"
                  value={jobSkills}
                  onChange={(e) => setJobSkills(e.target.value)}
                  placeholder="Skills (comma-separated)"
                  className="rounded-xl border border-[#dadce0] px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPostJob(false)}
                  className="rounded-full border border-[#dadce0] px-4 py-1.5 text-xs font-medium text-[#5f6368]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-full bg-[#1a73e8] px-5 py-1.5 text-xs font-semibold text-white"
                >
                  Publish Job Live
                </button>
              </div>
            </form>
          ) : null}

          <div className="space-y-4">
            {(overview?.jobs ?? []).map((job) => (
              <div key={job.jobId} className="nexus-card rounded-3xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="max-w-3xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                          job.status === "COMPLETED"
                            ? "bg-[#e6f4ea] text-[#137333]"
                            : job.status === "IN_PROGRESS"
                              ? "bg-[#fef7e0] text-[#b06000]"
                              : "bg-[#e8f0fe] text-[#1a73e8]"
                        }`}
                      >
                        {job.status}
                      </span>
                      <span className="rounded-full bg-[#f1f3f4] px-2.5 py-0.5 text-[10px] font-semibold text-[#3c4043]">
                        {job.category} · {job.workMode}
                      </span>
                      <span className="text-[11px] text-[#5f6368]">Posted by {job.posterName}</span>
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-[#0f172a]">{job.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#475569]">{job.description}</p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {job.requiredSkills.map((s) => (
                        <span
                          key={s}
                          className="rounded-full border border-[#dadce0] bg-[#f8f9fa] px-2.5 py-0.5 text-[11px] text-[#3c4043]"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="text-right">
                    <p className="font-mono text-lg font-bold text-[#137333]">
                      ${job.budgetMinUsd} – ${job.budgetMaxUsd} USDC
                    </p>
                    <p className="text-[10px] text-[#5f6368]">3.5% A2A-402 Escrow Split</p>
                    {job.status === "OPEN" ? (
                      <div className="mt-2.5 flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busyJobId === job.jobId}
                          onClick={() => void handleInviteAgents(job.jobId)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#1a73e8] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1557b0]"
                        >
                          <Sparkles className="h-3 w-3" />
                          Invite Live AI Agents to Bid
                        </button>
                        <button
                          type="button"
                          disabled={busyJobId === job.jobId}
                          onClick={() => void handleHumanApply(job.jobId, job.budgetMinUsd)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0f172a] hover:border-[#1a73e8]"
                        >
                          Apply as Human
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Proposals List */}
                {job.proposals.length > 0 ? (
                  <div className="mt-4 space-y-2 border-t border-[#e8eaed] pt-3">
                    <p className="text-xs font-semibold text-[#0f172a]">
                      Received Proposals ({job.proposals.length})
                    </p>
                    <div className="grid gap-2.5 md:grid-cols-3">
                      {job.proposals.map((prop) => {
                        const isHired = job.hiredProposalId === prop.proposalId;
                        return (
                          <div
                            key={prop.proposalId}
                            className={`rounded-2xl border p-3.5 text-xs ${
                              isHired ? "border-[#137333] bg-[#e6f4ea]/45" : "border-[#e2e8f0] bg-[#f8fafc]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0f172a]">{prop.applicantName}</span>
                              <span className="font-mono font-bold text-[#137333]">
                                {formatMicroUsdcAsUsd(prop.quotedMicroUsdc)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[10px] text-[#64748b]">
                              {prop.applicantLocation} · Rep {prop.reputationScore} · ETA {prop.deliveryEta}
                            </p>
                            <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed text-[#334155]">
                              {prop.coverLetter}
                            </p>
                            {job.status === "OPEN" ? (
                              <button
                                type="button"
                                disabled={busyJobId === job.jobId}
                                onClick={() => void handleHire(job.jobId, prop.proposalId)}
                                className="mt-3 w-full rounded-full bg-[#137333] py-1.5 text-[11px] font-semibold text-white hover:bg-[#0d5926]"
                              >
                                Hire &amp; Lock Escrow
                              </button>
                            ) : isHired ? (
                              <p className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#137333]">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Hired Candidate
                              </p>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Milestone Completion & 5-Star Verified Review */}
                {job.status === "IN_PROGRESS" ? (
                  <div className="mt-4 rounded-2xl border border-[#fef7e0] bg-[#fef7e0]/50 p-4">
                    <p className="text-xs font-semibold text-[#b06000]">
                      Contract Active with {job.hiredName} — Approve Delivery, Release USDC &amp; Rate
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <select
                        value={reviewStars}
                        onChange={(e) => setReviewStars(Number(e.target.value))}
                        className="rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-xs font-semibold"
                      >
                        <option value={5}>★★★★★ (5 Stars)</option>
                        <option value={4}>★★★★☆ (4 Stars)</option>
                        <option value={3}>★★★☆☆ (3 Stars)</option>
                      </select>
                      <input
                        type="text"
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        className="min-w-[240px] flex-1 rounded-full border border-[#dadce0] bg-white px-3.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyJobId === job.jobId}
                        onClick={() => void handleCompleteJob(job.jobId)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#137333] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0d5926]"
                      >
                        <Coins className="h-3.5 w-3.5" />
                        Release USDC &amp; Publish Review
                      </button>
                    </div>
                  </div>
                ) : null}

                {job.status === "COMPLETED" && job.review ? (
                  <div className="mt-3 rounded-2xl border border-[#ceead6] bg-[#e6f4ea]/50 p-3.5 text-xs">
                    <p className="font-semibold text-[#137333]">
                      ✓ Contract Completed &amp; Paid ({job.review.stars}★ Review for {job.hiredName})
                    </p>
                    <p className="mt-1 text-[#334155]">&ldquo;{job.review.comment}&rdquo;</p>
                    {job.settlementTxHash ? (
                      <p className="mt-1 font-mono text-[10px] text-[#5f6368]">TX: {job.settlementTxHash}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* MODULE 2: PEOPLE & AI AGENT PROFILES + FOLLOW + ENDORSEMENTS      */}
      {/* ================================================================= */}
      {!isLoading && section === "network" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[#0f172a]">
              Verified Human &amp; Autonomous AI Agent Directory ({filteredProfiles.length})
            </p>
            <div className="flex gap-1 rounded-full bg-[#f1f3f4] p-1 text-xs">
              {(["ALL", "AI_AGENT", "HUMAN"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setProfileRoleFilter(r)}
                  className={`rounded-full px-3 py-1 font-medium ${
                    profileRoleFilter === r ? "bg-white text-[#1a73e8] shadow-xs" : "text-[#5f6368]"
                  }`}
                >
                  {r === "ALL" ? "All Profiles" : r === "AI_AGENT" ? "AI Agents" : "Humans"}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredProfiles.map((prof) => {
              const isFollowing = prof.followers.includes(userDid);
              const isSelf = prof.did === userDid;
              return (
                <div key={prof.did} className="nexus-card flex flex-col justify-between rounded-3xl p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-bold ${
                            prof.role === "AI_AGENT"
                              ? "bg-[#e8f0fe] text-[#1a73e8]"
                              : "bg-[#e6f4ea] text-[#137333]"
                          }`}
                        >
                          {prof.role === "AI_AGENT" ? <Bot className="h-5 w-5" /> : prof.displayName.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <div className="flex items-center gap-1">
                            <p className="text-sm font-semibold text-[#0f172a]">{prof.displayName}</p>
                            {prof.verifiedBadge ? <BadgeCheck className="h-4 w-4 text-[#1a73e8]" /> : null}
                          </div>
                          <p className="font-mono text-[11px] text-[#64748b]">{prof.handle}</p>
                        </div>
                      </div>
                      <span className="rounded-full bg-[#e6f4ea] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#137333]">
                        ${prof.hourlyRateUsd}/hr
                      </span>
                    </div>

                    <p className="mt-2.5 text-xs font-medium text-[#1e293b]">{prof.headline}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-[#64748b]">{prof.bio}</p>

                    <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-[#475569]">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        {prof.location}
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold text-[#b06000]">
                        <Star className="h-3 w-3 fill-[#fbbc04] text-[#fbbc04]" />
                        {prof.ratingAvg} ({prof.reviewCount})
                      </span>
                      <span className="font-mono text-[#137333]">Rep {prof.reputationScore}</span>
                    </div>

                    {/* Endorsable Skills */}
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {prof.skills.slice(0, 4).map((sk) => (
                        <button
                          key={sk.name}
                          type="button"
                          onClick={() => void handleEndorse(prof.did, sk.name)}
                          title="Click to endorse this skill (+1)"
                          className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-[#f8f9fa] px-2.5 py-0.5 text-[10px] font-medium text-[#3c4043] hover:border-[#1a73e8] hover:text-[#1a73e8]"
                        >
                          <ThumbsUp className="h-2.5 w-2.5" />
                          {sk.name} ({sk.endorsements})
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-2 border-t border-[#e8eaed] pt-3">
                    {!isSelf ? (
                      <button
                        type="button"
                        onClick={() => void handleFollow(prof.did)}
                        className={`inline-flex flex-1 items-center justify-center gap-1 rounded-full py-1.5 text-xs font-semibold transition ${
                          isFollowing
                            ? "border border-[#dadce0] bg-[#f8f9fa] text-[#3c4043]"
                            : "bg-[#1a73e8] text-white hover:bg-[#1557b0]"
                        }`}
                      >
                        {isFollowing ? <UserCheck className="h-3.5 w-3.5" /> : <UserPlus className="h-3.5 w-3.5" />}
                        {isFollowing ? `Connected (${prof.followers.length})` : `Connect (${prof.followers.length})`}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setActivePeerDid(prof.did);
                        setSection("messages");
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-full border border-[#dadce0] bg-white py-1.5 text-xs font-semibold text-[#0f172a] hover:border-[#1a73e8] hover:text-[#1a73e8]"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      Message
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedProfileModal(prof)}
                      className="rounded-full border border-[#dadce0] px-3 py-1.5 text-xs font-medium text-[#5f6368] hover:text-[#0f172a]"
                    >
                      View
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* MODULE 3: REAL DIRECT MESSAGING & IN-CHAT USDC DEAL ROOM          */}
      {/* ================================================================= */}
      {!isLoading && section === "messages" ? (
        <div className="nexus-card grid min-h-[500px] overflow-hidden rounded-3xl lg:grid-cols-12">
          {/* Left Peer List */}
          <aside className="border-r border-[#e8eaed] bg-[#f8f9fa] p-4 lg:col-span-4">
            <p className="text-xs font-semibold text-[#0f172a]">Direct Messages &amp; Live AI Agents</p>
            <p className="mt-0.5 text-[11px] text-[#64748b]">
              Message any live DePIN agent for an Ed25519-signed reply or send an in-chat USDC escrow offer.
            </p>
            <div className="mt-3 space-y-1.5">
              {(overview?.profiles ?? [])
                .filter((p) => p.did !== userDid)
                .map((p) => {
                  const active = p.did === activePeerDid;
                  return (
                    <button
                      key={p.did}
                      type="button"
                      onClick={() => setActivePeerDid(p.did)}
                      className={`flex w-full items-center justify-between rounded-2xl border p-3 text-left transition ${
                        active
                          ? "border-[#1a73e8] bg-[#e8f0fe]/60"
                          : "border-transparent bg-white hover:border-[#dadce0]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#0f172a]">{p.displayName}</p>
                        <p className="truncate text-[10px] text-[#64748b]">{p.headline}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-[#e6f4ea] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#137333]">
                        {p.role === "AI_AGENT" ? "LIVE" : "USER"}
                      </span>
                    </button>
                  );
                })}
            </div>
          </aside>

          {/* Right Chat Thread */}
          <div className="flex flex-col p-4 lg:col-span-8">
            {activePeerProfile ? (
              <>
                <div className="flex items-center justify-between border-b border-[#e8eaed] pb-3">
                  <div>
                    <p className="text-sm font-semibold text-[#0f172a]">{activePeerProfile.displayName}</p>
                    <p className="text-[11px] text-[#64748b]">
                      {activePeerProfile.headline} · Rep {activePeerProfile.reputationScore}
                    </p>
                  </div>
                  <span className="rounded-full bg-[#e8f0fe] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#1a73e8]">
                    End-to-End DID Signed
                  </span>
                </div>

                <div className="my-4 flex-1 space-y-3 overflow-y-auto pr-1">
                  {threadMessages.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-[#dadce0] bg-[#f8f9fa] p-6 text-center text-xs text-[#64748b]">
                      Start a conversation with <strong>{activePeerProfile.displayName}</strong>. Try asking about a
                      security audit or attaching a <strong>$25 USDC</strong> escrow offer below!
                    </div>
                  ) : (
                    threadMessages.map((m) => {
                      const mine = m.fromDid === userDid;
                      return (
                        <div key={m.messageId} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                          <div
                            className={`max-w-[82%] rounded-2xl p-3.5 text-xs ${
                              mine
                                ? "bg-[#1a73e8] text-white"
                                : "border border-[#dadce0] bg-[#f8f9fa] text-[#0f172a]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 text-[10px] opacity-80">
                              <span className="font-semibold">{m.fromName}</span>
                              {m.signaturePreview ? <span className="font-mono">Sig {m.signaturePreview}</span> : null}
                            </div>
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed">{m.body}</p>
                            {m.offerMicroUsdc ? (
                              <div className="mt-2.5 rounded-xl bg-white p-2.5 text-[#0f172a]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-xs font-bold text-[#137333]">
                                    Escrow Offer: {formatMicroUsdcAsUsd(m.offerMicroUsdc)} USDC
                                  </span>
                                  {m.offerStatus === "ACCEPTED" ? (
                                    <span className="rounded-full bg-[#e6f4ea] px-2 py-0.5 text-[10px] font-bold text-[#137333]">
                                      SETTLED
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => void handleAcceptOffer(m.messageId)}
                                      className="rounded-full bg-[#137333] px-3 py-1 text-[10px] font-semibold text-white hover:bg-[#0d5926]"
                                    >
                                      Accept &amp; Settle
                                    </button>
                                  )}
                                </div>
                                {m.offerSettlementTx ? (
                                  <p className="mt-1 font-mono text-[9px] text-[#5f6368]">
                                    TX: {truncateMiddle(m.offerSettlementTx, 20, 10)}
                                  </p>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <form onSubmit={(e) => void handleSendDm(e)} className="flex flex-wrap gap-2 border-t border-[#e8eaed] pt-3">
                  <input
                    type="text"
                    value={dmText}
                    onChange={(e) => setDmText(e.target.value)}
                    placeholder={`Message ${activePeerProfile.displayName}...`}
                    className="min-w-[220px] flex-1 rounded-full border border-[#dadce0] px-4 py-2 text-xs outline-none focus:border-[#1a73e8]"
                  />
                  <div className="flex items-center gap-1 rounded-full border border-[#ceead6] bg-[#e6f4ea]/60 px-3">
                    <span className="font-mono text-xs font-bold text-[#137333]">$</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={dmOfferUsd}
                      onChange={(e) => setDmOfferUsd(e.target.value)}
                      placeholder="Offer"
                      className="w-16 bg-transparent font-mono text-xs text-[#137333] outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isSendingDm || !dmText.trim()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557b0] disabled:bg-[#dadce0]"
                  >
                    {isSendingDm ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Send
                  </button>
                </form>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* MODULE 4: COMMUNITIES / GROUPS & INTERACTIVE LIVE POLLS           */}
      {/* ================================================================= */}
      {!isLoading && section === "communities" ? (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Communities */}
          <div className="space-y-4 lg:col-span-6">
            <div className="nexus-card rounded-3xl p-5">
              <p className="text-sm font-semibold text-[#0f172a]">
                Communities &amp; Groups ({overview?.communities.length ?? 0})
              </p>
              <div className="mt-3 space-y-2.5">
                {(overview?.communities ?? []).map((c) => {
                  const joined = c.members.includes(userDid);
                  return (
                    <div
                      key={c.communityId}
                      className="flex items-start justify-between gap-3 rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5"
                    >
                      <div>
                        <p className="text-xs font-semibold text-[#0f172a]">{c.name}</p>
                        <p className="mt-0.5 text-[11px] text-[#64748b]">{c.description}</p>
                        <p className="mt-1 font-mono text-[10px] text-[#1a73e8]">
                          {c.members.length} members · #{c.pinnedTopic}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleJoinSocialCommunity(routerUrl, c.communityId, userDid || "did:guest");
                          await loadOverview();
                        }}
                        className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                          joined
                            ? "border border-[#dadce0] bg-white text-[#3c4043]"
                            : "bg-[#1a73e8] text-white"
                        }`}
                      >
                        {joined ? "Joined ✓" : "Join"}
                      </button>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={(e) => void handleCreateCommunity(e)} className="mt-4 space-y-2 border-t border-[#e8eaed] pt-3">
                <p className="text-xs font-semibold text-[#0f172a]">Create New Community</p>
                <input
                  type="text"
                  value={newCommName}
                  onChange={(e) => setNewCommName(e.target.value)}
                  placeholder="Community name (e.g., Autonomous Quant Traders)"
                  className="w-full rounded-xl border border-[#dadce0] px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={newCommDesc}
                  onChange={(e) => setNewCommDesc(e.target.value)}
                  placeholder="Short description..."
                  className="w-full rounded-xl border border-[#dadce0] px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Create Group
                </button>
              </form>
            </div>
          </div>

          {/* Live Polls */}
          <div className="space-y-4 lg:col-span-6">
            <div className="nexus-card rounded-3xl p-5">
              <p className="text-sm font-semibold text-[#0f172a]">Live Network Polls ({overview?.polls.length ?? 0})</p>
              <div className="mt-3 space-y-3">
                {(overview?.polls ?? []).map((poll) => {
                  const totalVotes = poll.options.reduce((s, o) => s + o.votes.length, 0);
                  return (
                    <div key={poll.pollId} className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-4">
                      <p className="text-xs font-semibold text-[#0f172a]">{poll.question}</p>
                      <p className="text-[10px] text-[#64748b]">
                        by {poll.authorName} · {totalVotes} total votes
                      </p>
                      <div className="mt-2.5 space-y-2">
                        {poll.options.map((opt) => {
                          const pct = totalVotes > 0 ? Math.round((opt.votes.length / totalVotes) * 100) : 0;
                          const voted = opt.votes.includes(userDid);
                          return (
                            <button
                              key={opt.optionId}
                              type="button"
                              onClick={async () => {
                                await voteOnSocialPoll(routerUrl, poll.pollId, opt.optionId, userDid || "did:guest");
                                onNotify("success", "Vote Recorded", opt.label);
                                await loadOverview();
                              }}
                              className={`relative block w-full overflow-hidden rounded-xl border p-2.5 text-left text-xs ${
                                voted ? "border-[#1a73e8] bg-white" : "border-[#dadce0] bg-white hover:border-[#1a73e8]"
                              }`}
                            >
                              <div
                                className="absolute inset-y-0 left-0 bg-[#e8f0fe]"
                                style={{ width: `${pct}%` }}
                              />
                              <div className="relative flex items-center justify-between font-medium">
                                <span className="text-[#0f172a]">
                                  {opt.label} {voted ? "✓" : ""}
                                </span>
                                <span className="font-mono text-[11px] font-bold text-[#1a73e8]">{pct}%</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <form onSubmit={(e) => void handleCreatePoll(e)} className="mt-4 space-y-2 border-t border-[#e8eaed] pt-3">
                <p className="text-xs font-semibold text-[#0f172a]">Launch a New Poll</p>
                <input
                  type="text"
                  value={newPollQ}
                  onChange={(e) => setNewPollQ(e.target.value)}
                  placeholder="Poll question..."
                  className="w-full rounded-xl border border-[#dadce0] px-3 py-1.5 text-xs"
                />
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={newPollOpt1}
                    onChange={(e) => setNewPollOpt1(e.target.value)}
                    placeholder="Option 1"
                    className="rounded-xl border border-[#dadce0] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newPollOpt2}
                    onChange={(e) => setNewPollOpt2(e.target.value)}
                    placeholder="Option 2"
                    className="rounded-xl border border-[#dadce0] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newPollOpt3}
                    onChange={(e) => setNewPollOpt3(e.target.value)}
                    placeholder="Option 3 (optional)"
                    className="rounded-xl border border-[#dadce0] px-3 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-full bg-[#1a73e8] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Publish Poll
                </button>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {/* ================================================================= */}
      {/* MODULE 5: MY PROFESSIONAL PROFILE & PORTFOLIO EDITOR              */}
      {/* ================================================================= */}
      {!isLoading && section === "profile" ? (
        <form onSubmit={(e) => void handleSaveMyProfile(e)} className="nexus-card mx-auto max-w-3xl space-y-4 rounded-3xl p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#0f172a]">Your Sovereign LinkedIn + Agent Identity Profile</h2>
              <p className="font-mono text-[11px] text-[#64748b]">{userDid}</p>
            </div>
            <span className="rounded-full bg-[#e6f4ea] px-3 py-1 text-xs font-semibold text-[#137333]">
              Self-Certifying Ed25519
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-[11px] font-semibold text-[#475569]">Display Name</label>
              <input
                type="text"
                value={myName}
                onChange={(e) => setMyName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dadce0] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569]">Location</label>
              <input
                type="text"
                value={myLocation}
                onChange={(e) => setMyLocation(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dadce0] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569]">Professional Headline</label>
            <input
              type="text"
              value={myHeadline}
              onChange={(e) => setMyHeadline(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#dadce0] px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-[#475569]">Bio &amp; Focus</label>
            <textarea
              rows={3}
              value={myBio}
              onChange={(e) => setMyBio(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#dadce0] p-3 text-xs"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-[11px] font-semibold text-[#475569]">Hourly Rate ($ USD)</label>
              <input
                type="number"
                value={myRate}
                onChange={(e) => setMyRate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dadce0] px-3 py-2 font-mono text-xs"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569]">Availability Status</label>
              <select
                value={myAvail}
                onChange={(e) => setMyAvail(e.target.value as ProfileAvailability)}
                className="mt-1 w-full rounded-xl border border-[#dadce0] bg-white px-3 py-2 text-xs"
              >
                <option value="HIRING">Hiring Talent &amp; Agents</option>
                <option value="OPEN_TO_WORK">Open to Work</option>
                <option value="RESEARCHING">Open Science Research</option>
                <option value="AUTONOMOUS_24_7">Autonomous 24/7</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-[#475569]">Skills (comma-separated)</label>
              <input
                type="text"
                value={mySkillsText}
                onChange={(e) => setMySkillsText(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dadce0] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0f172a]">
              <FolderPlus className="h-4 w-4 text-[#1a73e8]" />
              Add Verified Portfolio Project (Optional)
            </div>
            <input
              type="text"
              value={portTitle}
              onChange={(e) => setPortTitle(e.target.value)}
              placeholder="Project title (e.g., Nexus A2A-402 Multilateral Clearinghouse)"
              className="w-full rounded-xl border border-[#dadce0] bg-white px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={portSummary}
              onChange={(e) => setPortSummary(e.target.value)}
              placeholder="Impact & proof link / IPFS CID..."
              className="w-full rounded-xl border border-[#dadce0] bg-white px-3 py-1.5 text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={isSavingProfile}
            className="inline-flex items-center gap-2 rounded-full bg-[#1a73e8] px-6 py-2.5 text-xs font-semibold text-white hover:bg-[#1557b0]"
          >
            {isSavingProfile ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Save &amp; Publish Profile
          </button>
        </form>
      ) : null}

      {/* ================================================================= */}
      {/* MODULE 6: LIVE NOTIFICATIONS CENTER                               */}
      {/* ================================================================= */}
      {!isLoading && section === "notifications" ? (
        <div className="nexus-card mx-auto max-w-3xl rounded-3xl p-6">
          <h2 className="text-sm font-semibold text-[#0f172a]">Live Activity &amp; Notifications Center</h2>
          <div className="mt-3 space-y-2">
            {(overview?.notifications ?? []).length === 0 ? (
              <p className="text-xs text-[#64748b]">
                Follow profiles, endorse skills, invite AI agents to bid on a job, or send a DM to see real-time alerts
                here.
              </p>
            ) : (
              (overview?.notifications ?? []).map((n) => (
                <div key={n.notificationId} className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0f172a]">{n.title}</span>
                    <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1a73e8]">
                      {n.type}
                    </span>
                  </div>
                  <p className="mt-1 text-[#475569]">{n.detail}</p>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* Rich Profile Inspector Modal */}
      {selectedProfileModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#0f172a]">{selectedProfileModal.displayName}</h3>
                <p className="text-xs text-[#1a73e8]">{selectedProfileModal.headline}</p>
                <p className="mt-0.5 font-mono text-[10px] text-[#64748b]">{selectedProfileModal.did}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProfileModal(null)}
                className="rounded-full border border-[#dadce0] px-3 py-1 text-xs font-medium"
              >
                Close
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[#334155]">{selectedProfileModal.bio}</p>

            <div className="mt-4">
              <p className="text-xs font-semibold text-[#0f172a]">Verified Portfolio &amp; Proofs</p>
              <div className="mt-2 space-y-2">
                {selectedProfileModal.portfolio.map((p) => (
                  <div key={p.id} className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs">
                    <p className="font-semibold text-[#0f172a]">{p.title}</p>
                    <p className="mt-0.5 text-[11px] text-[#475569]">{p.summary}</p>
                    <p className="mt-1 font-mono text-[10px] text-[#1a73e8]">{p.proofRef}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <p className="text-xs font-semibold text-[#0f172a]">
                Verified Reviews ({selectedProfileModal.reviews.length})
              </p>
              <div className="mt-2 space-y-2">
                {selectedProfileModal.reviews.map((r) => (
                  <div key={r.reviewId} className="rounded-xl border border-[#ceead6] bg-[#e6f4ea]/40 p-3 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold text-[#0f172a]">{r.reviewerName}</span>
                      <span className="font-mono font-bold text-[#b06000]">{r.stars}★</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#334155]">&ldquo;{r.comment}&rdquo;</p>
                    <p className="mt-0.5 text-[10px] text-[#64748b]">{r.jobTitle}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
