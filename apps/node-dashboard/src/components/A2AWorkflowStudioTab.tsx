"use client";

import {
  Brain,
  Check,
  CheckCircle2,
  Copy,
  FileJson2,
  GitCommitHorizontal,
  Loader2,
  PauseCircle,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  approveA2ATask,
  fetchA2AAgentCard,
  fetchA2ATasks,
  fetchAgentMemory,
  formatMicroUsdcAsUsd,
  rewindA2ATask,
  sendA2ATask,
  truncateMiddle,
  writeAgentMemory,
  type A2AStatefulTask,
  type AgentMemoryRecord,
} from "@/lib/api";

interface A2AWorkflowStudioTabProps {
  routerUrl: string;
  userDid: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
}

export function A2AWorkflowStudioTab({ routerUrl, userDid, onNotify }: A2AWorkflowStudioTabProps) {
  const [agentCard, setAgentCard] = useState<Record<string, unknown> | null>(null);
  const [tasks, setTasks] = useState<A2AStatefulTask[]>([]);
  const [memories, setMemories] = useState<AgentMemoryRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // New Stateful A2A + LangGraph Task
  const [objective, setObjective] = useState(
    "Verify cross-region DeFi liquidity oracle, check zkTLS proofs, and settle x402 invoice"
  );
  const [requireHitl, setRequireHitl] = useState(true);
  const [x402FeeUsd, setX402FeeUsd] = useState("5");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  // Shared Agent Memory Store
  const [memSearch, setMemSearch] = useState("");
  const [memNamespace, setMemNamespace] = useState("browser-selectors");
  const [memKey, setMemKey] = useState("");
  const [memContent, setMemContent] = useState("");
  const [copiedCard, setCopiedCard] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [card, tList, mList] = await Promise.all([
        fetchA2AAgentCard(routerUrl),
        fetchA2ATasks(routerUrl),
        fetchAgentMemory(routerUrl, memSearch || undefined),
      ]);
      setAgentCard(card);
      setTasks(tList);
      setMemories(mList);
    } catch (err) {
      onNotify("error", "Failed to load A2A / LangGraph Studio", err instanceof Error ? err.message : undefined);
    } finally {
      setIsLoading(false);
    }
  }, [routerUrl, memSearch, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleLaunchTask(e: React.FormEvent) {
    e.preventDefault();
    if (!objective.trim()) return;
    setIsSubmitting(true);
    try {
      const created = await sendA2ATask(routerUrl, {
        objective: objective.trim(),
        requesterDid: userDid || undefined,
        requiresHumanApproval: requireHitl,
        x402RequiredMicroUsdc: Math.round(Math.max(0, Number(x402FeeUsd) || 5) * 1_000_000),
      });
      onNotify(
        "success",
        created.state === "input-required"
          ? "Task Paused at LangGraph HITL + x402 Gate"
          : "Autonomous A2A Task Completed",
        `Task ${created.taskId} · ${created.checkpoints.length} checkpoints recorded`
      );
      await loadAll();
    } catch (err) {
      onNotify("error", "Task creation failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleApprove(taskId: string) {
    setBusyTaskId(taskId);
    try {
      await approveA2ATask(routerUrl, taskId, "Human verified checkpoints & approved x402 release");
      onNotify("success", "HITL Approved & Signed A2A Artifact Emitted", "Learning persisted to Shared Agent Memory");
      await loadAll();
    } catch (err) {
      onNotify("error", "Approval failed", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleRewind(taskId: string, checkpointId: string) {
    setBusyTaskId(taskId);
    try {
      await rewindA2ATask(routerUrl, taskId, checkpointId);
      onNotify("success", "LangGraph Time-Travel Rewind Complete", `Restored checkpoint ${checkpointId}`);
      await loadAll();
    } catch (err) {
      onNotify("error", "Rewind failed", err instanceof Error ? err.message : undefined);
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleWriteMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!memContent.trim()) return;
    try {
      await writeAgentMemory(routerUrl, {
        namespace: memNamespace,
        key: memKey.trim() || `fact_${Date.now().toString(36)}`,
        content: memContent.trim(),
        tags: [memNamespace, "verified"],
        authorDid: userDid || "did:trustchain:mainnet:founder",
        authorLabel: "Founder Policy",
      });
      setMemKey("");
      setMemContent("");
      onNotify("success", "Stored in Shared Agent Memory", "Accessible across all connected A2A/MCP agents");
      await loadAll();
    } catch (err) {
      onNotify("error", "Memory write failed", err instanceof Error ? err.message : undefined);
    }
  }

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 pt-5 sm:px-6">
      {/* Hero Banner */}
      <div className="nexus-card rounded-3xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3 py-1 text-xs font-semibold text-[#1a73e8]">
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              Google A2A Protocol (26k★) · LangGraph Checkpoints (45k★) · Coinbase x402
            </span>
            <h1 className="mt-2.5 text-2xl font-semibold text-[#0f172a]">
              A2A Stateful Task Machine, HITL Checkpoints &amp; Shared Agent Memory
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              Standard <code className="font-mono text-[#1a73e8]">/.well-known/agent-card.json</code> discovery,
              checkpointed execution graphs with <strong>Human-in-the-Loop (HITL) interrupt gates</strong>,{" "}
              <strong>time-travel rewind</strong> to any prior step, and a shared episodic memory store persisted across
              autonomous agents.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!agentCard) return;
              void navigator.clipboard.writeText(JSON.stringify(agentCard, null, 2));
              setCopiedCard(true);
              setTimeout(() => setCopiedCard(false), 1600);
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-4 py-2 text-xs font-semibold text-[#0f172a] hover:border-[#1a73e8]"
          >
            {copiedCard ? <Check className="h-3.5 w-3.5 text-[#137333]" /> : <Copy className="h-3.5 w-3.5" />}
            Copy Official A2A Agent Card JSON
          </button>
        </div>
      </div>

      {/* Main Grid: Stateful Task Runner (Left 7) + Shared Memory & Agent Card (Right 5) */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          {/* Task Launcher */}
          <form onSubmit={(e) => void handleLaunchTask(e)} className="nexus-card space-y-3 rounded-3xl p-5">
            <p className="text-sm font-semibold text-[#0f172a]">1. Dispatch Stateful A2A + LangGraph Task</p>
            <textarea
              rows={2}
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              className="w-full rounded-2xl border border-[#cbd5e1] p-3 text-xs outline-none focus:border-[#1a73e8]"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#334155]">
                  <input
                    type="checkbox"
                    checked={requireHitl}
                    onChange={(e) => setRequireHitl(e.target.checked)}
                    className="h-4 w-4 rounded text-[#1a73e8]"
                  />
                  Pause at HITL + x402 Approval Gate
                </label>
                <div className="flex items-center gap-1 rounded-full border border-[#ceead6] bg-[#e6f4ea] px-2.5 py-1 text-xs">
                  <span className="font-mono font-bold text-[#137333]">$</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={x402FeeUsd}
                    onChange={(e) => setX402FeeUsd(e.target.value)}
                    className="w-12 bg-transparent font-mono font-semibold text-[#137333] outline-none"
                  />
                  <span className="text-[10px] text-[#137333]">x402</span>
                </div>
              </div>
              <button
                type="submit"
                disabled={isSubmitting || !objective.trim()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1557b0]"
              >
                {isSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Send A2A Task
              </button>
            </div>
          </form>

          {/* Stateful Task Checkpoints & Time-Travel Rewind Cards */}
          {isLoading ? (
            <div className="nexus-card p-8 text-center text-xs text-[#64748b]">Loading A2A tasks...</div>
          ) : tasks.length === 0 ? (
            <div className="nexus-card rounded-3xl p-8 text-center text-xs text-[#64748b]">
              Click <strong>Send A2A Task</strong> above to watch a live LangGraph state machine execute, pause at the{" "}
              <code>input-required</code> HITL + x402 gate, approve, and time-travel rewind across checkpoints.
            </div>
          ) : (
            tasks.map((task) => (
              <div key={task.taskId} className="nexus-card space-y-3 rounded-3xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          task.state === "completed"
                            ? "bg-[#e6f4ea] text-[#137333]"
                            : task.state === "input-required"
                              ? "bg-[#fef7e0] text-[#b06000]"
                              : "bg-[#e8f0fe] text-[#1a73e8]"
                        }`}
                      >
                        {task.state}
                      </span>
                      <span className="font-mono text-[11px] text-[#64748b]">
                        {task.taskId} · {task.assignedAgentCity}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-[#0f172a]">{task.objective}</p>
                  </div>

                  {task.state === "input-required" || task.state === "working" ? (
                    <button
                      type="button"
                      disabled={busyTaskId === task.taskId}
                      onClick={() => void handleApprove(task.taskId)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#137333] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0d5926]"
                    >
                      {busyTaskId === task.taskId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      Approve HITL &amp; Settle {formatMicroUsdcAsUsd(task.x402RequiredMicroUsdc)}
                    </button>
                  ) : null}
                </div>

                {/* Checkpointed Timeline with Time-Travel Rewind */}
                <div className="space-y-2 border-t border-[#e8eaed] pt-3">
                  <p className="text-[11px] font-semibold text-[#64748b]">
                    LangGraph Checkpoints ({task.checkpoints.length}) — Click Rewind to Time-Travel
                  </p>
                  {task.checkpoints.map((cp) => (
                    <div
                      key={cp.checkpointId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {cp.state === "input-required" ? (
                            <PauseCircle className="h-3.5 w-3.5 text-[#b06000]" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#137333]" />
                          )}
                          <span className="font-mono text-[11px] font-bold text-[#0f172a]">
                            Step {cp.stepIndex} · {cp.nodeName}
                          </span>
                          <span className="font-mono text-[10px] text-[#64748b]">
                            #{truncateMiddle(cp.stateHashSha256, 8, 6)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[#475569]">{cp.summary}</p>
                      </div>
                      <button
                        type="button"
                        disabled={busyTaskId === task.taskId}
                        onClick={() => void handleRewind(task.taskId, cp.checkpointId)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#334155] hover:border-[#1a73e8] hover:text-[#1a73e8]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Rewind
                      </button>
                    </div>
                  ))}
                </div>

                {task.artifacts.length > 0 ? (
                  <pre className="overflow-auto rounded-2xl bg-[#0f172a] p-3 font-mono text-[10px] text-[#34d399]">
                    {task.artifacts[0]!.content}
                  </pre>
                ) : null}
              </div>
            ))
          )}
        </div>

        {/* Right: Shared Agent Long-Term Memory Store + Live Official Agent Card */}
        <div className="space-y-4 lg:col-span-5">
          <div className="nexus-card space-y-3 rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Brain className="h-5 w-5 text-[#1a73e8]" />
                <h2 className="text-sm font-semibold text-[#0f172a]">
                  2. Shared Agent Memory Store ({memories.length})
                </h2>
              </div>
              <span className="rounded-full bg-[#e6f4ea] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#137333]">
                Cross-Session Recall
              </span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
              <input
                type="search"
                value={memSearch}
                onChange={(e) => setMemSearch(e.target.value)}
                placeholder="Search episodic & semantic agent memory..."
                className="w-full rounded-full border border-[#dadce0] bg-[#f8fafc] py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[#1a73e8] focus:bg-white"
              />
            </div>

            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {memories.map((m) => (
                <div key={m.memoryId} className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1a73e8]">
                      {m.namespace}/{m.key}
                    </span>
                    <span className="font-mono text-[10px] text-[#137333]">
                      {Math.round(m.confidence * 100)}% conf
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#334155]">{m.content}</p>
                </div>
              ))}
            </div>

            <form onSubmit={(e) => void handleWriteMemory(e)} className="space-y-2 border-t border-[#e8eaed] pt-3">
              <p className="text-xs font-semibold text-[#0f172a]">Write Verified Policy / Knowledge to Memory</p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={memNamespace}
                  onChange={(e) => setMemNamespace(e.target.value)}
                  placeholder="Namespace"
                  className="rounded-xl border border-[#dadce0] px-2.5 py-1.5 font-mono text-xs"
                />
                <input
                  type="text"
                  value={memKey}
                  onChange={(e) => setMemKey(e.target.value)}
                  placeholder="Memory key"
                  className="rounded-xl border border-[#dadce0] px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
              <textarea
                rows={2}
                value={memContent}
                onChange={(e) => setMemContent(e.target.value)}
                placeholder="Store a verified selector, rule, or learned fact for all agents..."
                className="w-full rounded-xl border border-[#dadce0] p-2.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-full bg-[#0f172a] px-4 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Save to Agent Memory
              </button>
            </form>
          </div>

          {/* Official Google A2A Agent Card Preview */}
          <div className="nexus-card rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                <FileJson2 className="h-4 w-4 text-[#1a73e8]" />
                Official Google A2A Agent Card
              </div>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#137333]">
                <ShieldCheck className="h-3 w-3" />
                /.well-known/agent-card.json
              </span>
            </div>
            <pre className="mt-2.5 max-h-56 overflow-auto rounded-2xl bg-[#0f172a] p-3 font-mono text-[10px] leading-relaxed text-[#e2e8f0]">
              {agentCard ? JSON.stringify(agentCard, null, 2) : "// Loading A2A Agent Card..."}
            </pre>
          </div>
        </div>
      </div>
    </main>
  );
}
