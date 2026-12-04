"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bookmark,
  Bot,
  Box,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Globe2,
  History,
  Loader2,
  Lock,
  MousePointerClick,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  cdpAction,
  cdpExtract,
  cdpNavigate,
  cdpReplay,
  runDepinBrowserRoute,
  truncateMiddle,
  type CdpBrowserSnapshot,
  type DepinBrowseResult,
} from "@/lib/api";

interface NexusBrowserWorkbenchProps {
  routerUrl: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
}

const SPEED_DIAL = [
  { title: "Example.com", url: "https://example.com" },
  { title: "Hacker News", url: "https://news.ycombinator.com" },
  { title: "Wikipedia · AI", url: "https://en.wikipedia.org/wiki/Artificial_intelligence" },
  { title: "GitHub Explore", url: "https://github.com/explore" },
  { title: "HTTPbin Forms", url: "https://httpbin.org/forms/post" },
];

export function NexusBrowserWorkbench({ routerUrl, onNotify }: NexusBrowserWorkbenchProps) {
  const [urlInput, setUrlInput] = useState("https://example.com");
  const [snapshot, setSnapshot] = useState<CdpBrowserSnapshot | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("Launching real Headless Chrome CDP...");
  const [showSomBoxes, setShowSomBoxes] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<"act" | "axtree" | "markdown" | "replay">("act");

  // Stagehand act() / observe() / extract() controls
  const [actInstruction, setActInstruction] = useState("");
  const [elementFilter, setElementFilter] = useState("");
  const [typeDrafts, setTypeDrafts] = useState<Record<number, string>>({});
  const [schemaFields, setSchemaFields] = useState("title, summary, links, buttons, inputs");
  const [extractedJson, setExtractedJson] = useState<Record<string, unknown> | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Optional 3-Node zkTLS Consensus Proof check
  const [zkProof, setZkProof] = useState<DepinBrowseResult | null>(null);
  const [isVerifyingZk, setIsVerifyingZk] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);

  async function handleNavigate(targetUrl?: string) {
    const dest = (targetUrl ?? urlInput).trim();
    if (!dest) return;
    setUrlInput(dest);
    setIsBusy(true);
    setBusyLabel(`Rendering ${dest} in Headless Chrome CDP...`);
    setExtractedJson(null);
    setZkProof(null);
    try {
      const snap = await cdpNavigate(routerUrl, { sessionId: snapshot?.sessionId, url: dest });
      setSnapshot(snap);
      setUrlInput(snap.url);
      onNotify(
        "success",
        `Live Chrome CDP Rendered (${snap.latencyMs}ms)`,
        `${snap.interactiveElements.length} indexed [1..N] elements · AXTree & Markdown ready`
      );
    } catch (err) {
      onNotify("error", "CDP Browser Navigation Failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsBusy(false);
    }
  }

  async function runCdpAction(
    action: "click" | "click_xy" | "type" | "scroll" | "back" | "forward" | "reload" | "act",
    extra?: { index?: number; x?: number; y?: number; text?: string; submit?: boolean; direction?: "up" | "down"; instruction?: string },
    label?: string
  ) {
    if (!snapshot) return;
    setIsBusy(true);
    setBusyLabel(label ?? `Executing CDP ${action}...`);
    try {
      const next = await cdpAction(routerUrl, {
        sessionId: snapshot.sessionId,
        action,
        ...extra,
      });
      setSnapshot(next);
      setUrlInput(next.url);
    } catch (err) {
      onNotify("error", `CDP ${action} failed`, err instanceof Error ? err.message : undefined);
    } finally {
      setIsBusy(false);
    }
  }

  function handleCanvasPixelClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!snapshot || isBusy || !imgRef.current) return;
    const bounds = imgRef.current.getBoundingClientRect();
    const scaleX = snapshot.viewport.width / bounds.width;
    const scaleY = snapshot.viewport.height / bounds.height;
    const x = Math.round((e.clientX - bounds.left) * scaleX);
    const y = Math.round((e.clientY - bounds.top) * scaleY);
    void runCdpAction("click_xy", { x, y }, `Clicking real viewport pixel (${x}, ${y})...`);
  }

  async function handleRunSchemaExtract() {
    if (!snapshot) return;
    setIsBusy(true);
    setBusyLabel("Extracting structured JSON schema from live DOM...");
    try {
      const fields = schemaFields
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean);
      const data = await cdpExtract(routerUrl, snapshot.sessionId, fields);
      setExtractedJson(data);
      onNotify("success", "Structured Schema Extracted", `${Object.keys(data).length} JSON keys ready`);
    } catch (err) {
      onNotify("error", "Extraction failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleDeterministicReplay() {
    if (!snapshot) return;
    setIsBusy(true);
    setBusyLabel(`Replaying ${snapshot.recordedSteps.length} recorded steps (0 LLM tokens)...`);
    try {
      const out = await cdpReplay(routerUrl, snapshot.sessionId);
      setSnapshot(out.finalSnapshot);
      setUrlInput(out.finalSnapshot.url);
      onNotify("success", `Replayed ${out.replayedSteps} Steps Deterministically`, "Zero LLM tokens consumed!");
    } catch (err) {
      onNotify("error", "Replay failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRunZkConsensus() {
    const dest = snapshot?.url || urlInput.trim();
    if (!dest) return;
    setIsVerifyingZk(true);
    try {
      const res = await runDepinBrowserRoute({ routerUrl, url: dest, sensitive: true });
      setZkProof(res);
      onNotify(
        "success",
        `3-Node zkTLS Consensus Verified (${res.quorumAgreed} Nodes Agreed)`,
        `DOM SHA-256 ${truncateMiddle(res.winningResponse.page.domSha256, 16, 8)}`
      );
    } catch (err) {
      onNotify("error", "3-Node zkTLS check failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsVerifyingZk(false);
    }
  }

  function copyContent(id: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  }

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const dl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dl;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(dl);
  }

  const filteredElements = useMemo(() => {
    const all = snapshot?.interactiveElements ?? [];
    const q = elementFilter.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        (e.href ?? "").toLowerCase().includes(q) ||
        String(e.index) === q
    );
  }, [snapshot, elementFilter]);

  return (
    <main className="mx-auto max-w-7xl px-4 pt-5 sm:px-6">
      {/* Architecture Credit Banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d2e3fc] bg-[#e8f0fe]/60 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#1a73e8] px-2.5 py-0.5 font-mono text-[10px] font-bold text-white">
            REAL CHROME CDP ENGINE
          </span>
          <span className="font-medium text-[#0f172a]">
            Built from GitHub&apos;s top AI browser patterns: <strong>browser-use</strong> [1..N] Set-of-Mark +{" "}
            <strong>Stagehand</strong> act/observe/extract + <strong>Playwright-MCP</strong> AXTree +{" "}
            <strong>Firecrawl</strong> Markdown + <strong>Lightpanda</strong> Replay
          </span>
        </div>
        {snapshot ? (
          <span className="font-mono text-[11px] font-semibold text-[#137333]">
            Session {snapshot.sessionId} · {snapshot.interactiveElements.length} Interactive Handles
          </span>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-3xl border border-[#dadce0] bg-white shadow-sm">
        {/* 1. Real Chromium Browser Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#e8eaed] bg-[#f8f9fa] px-3 py-2.5">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              disabled={!snapshot?.canGoBack || isBusy}
              onClick={() => void runCdpAction("back")}
              title="Back"
              className="rounded-full p-1.5 text-[#3c4043] hover:bg-[#e8eaed] disabled:opacity-35"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!snapshot?.canGoForward || isBusy}
              onClick={() => void runCdpAction("forward")}
              title="Forward"
              className="rounded-full p-1.5 text-[#3c4043] hover:bg-[#e8eaed] disabled:opacity-35"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!snapshot || isBusy}
              onClick={() => void runCdpAction("reload")}
              title="Reload Live Chrome Tab"
              className="rounded-full p-1.5 text-[#3c4043] hover:bg-[#e8eaed] disabled:opacity-35"
            >
              <RefreshCw className={`h-4 w-4 ${isBusy ? "animate-spin text-[#1a73e8]" : ""}`} />
            </button>
            <button
              type="button"
              disabled={!snapshot || isBusy}
              onClick={() => void runCdpAction("scroll", { direction: "up" })}
              title="Scroll Up"
              className="rounded-full p-1.5 text-[#3c4043] hover:bg-[#e8eaed] disabled:opacity-35"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!snapshot || isBusy}
              onClick={() => void runCdpAction("scroll", { direction: "down" })}
              title="Scroll Down"
              className="rounded-full p-1.5 text-[#3c4043] hover:bg-[#e8eaed] disabled:opacity-35"
            >
              <ArrowDown className="h-4 w-4" />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleNavigate();
            }}
            className="flex min-w-[240px] flex-1 items-center gap-2 rounded-full border border-[#dadce0] bg-white px-3.5 py-1.5 focus-within:border-[#1a73e8] focus-within:ring-2 focus-within:ring-[#1a73e8]/15"
          >
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#137333]" />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Enter any JS website URL (e.g. https://news.ycombinator.com)..."
              className="w-full bg-transparent font-mono text-xs text-[#202124] outline-none"
            />
            <button
              type="submit"
              disabled={isBusy}
              className="rounded-full bg-[#1a73e8] px-3.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1557b0]"
            >
              Open in Chrome
            </button>
          </form>

          <button
            type="button"
            onClick={() => setShowSomBoxes((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              showSomBoxes
                ? "bg-[#e8f0fe] text-[#1a73e8]"
                : "border border-[#dadce0] bg-white text-[#5f6368]"
            }`}
          >
            <Box className="h-3.5 w-3.5" />
            SoM [1..N] {showSomBoxes ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            disabled={isVerifyingZk}
            onClick={() => void handleRunZkConsensus()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#ceead6] bg-[#e6f4ea] px-3 py-1.5 text-xs font-semibold text-[#137333] hover:bg-[#ceead6]"
          >
            {isVerifyingZk ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            3-Node zkTLS Proof
          </button>
        </div>

        {/* 2. Speed Dial Bookmarks Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8eaed] bg-white px-3 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <Bookmark className="h-3 w-3 text-[#5f6368]" />
            {SPEED_DIAL.map((s) => (
              <button
                key={s.url}
                type="button"
                onClick={() => void handleNavigate(s.url)}
                className="rounded-full px-2.5 py-0.5 font-medium text-[#3c4043] hover:bg-[#f1f3f4] hover:text-[#1a73e8]"
              >
                {s.title}
              </button>
            ))}
          </div>
          <span className="font-mono text-[10px] text-[#5f6368]">
            Click ANY pixel or [N] badge directly on the live webpage canvas!
          </span>
        </div>

        {/* 3. Split Studio: Live Rendered Chrome Viewport (Left 8 cols) + AI Agent Deck (Right 4 cols) */}
        <div className="grid min-h-[580px] lg:grid-cols-12">
          {/* LEFT: REAL LIVE RENDERED CHROME VIEWPORT WITH SET-OF-MARK [1..N] OVERLAYS */}
          <div className="flex flex-col bg-[#0f172a] p-4 lg:col-span-8">
            {snapshot?.screenshotDataUrl ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#cbd5e1]">
                  <span className="truncate font-semibold text-white">{snapshot.title}</span>
                  <span className="font-mono text-[#34d399]">
                    1280×720 Live Chromium · Scroll {snapshot.scrollY}/{snapshot.scrollHeight}px · {snapshot.latencyMs}ms
                  </span>
                </div>

                {/* Interactive Live Rendered Webpage + Painted Set-of-Mark Bounding Boxes */}
                <div
                  onClick={handleCanvasPixelClick}
                  className="relative w-full cursor-crosshair overflow-hidden rounded-2xl border border-[#334155] bg-white shadow-lg"
                >
                  <img
                    ref={imgRef}
                    src={snapshot.screenshotDataUrl}
                    alt={snapshot.title}
                    className="block h-auto w-full select-none"
                    draggable={false}
                  />

                  {/* browser-use Set-of-Mark [1..N] Bounding Box Overlays */}
                  {showSomBoxes
                    ? snapshot.interactiveElements.map((el) => {
                        const leftPct = (el.rect.x / snapshot.viewport.width) * 100;
                        const topPct = (el.rect.y / snapshot.viewport.height) * 100;
                        const widthPct = (el.rect.width / snapshot.viewport.width) * 100;
                        const heightPct = (el.rect.height / snapshot.viewport.height) * 100;
                        const isInput = el.tag === "input" || el.tag === "textarea";
                        return (
                          <button
                            key={el.index}
                            type="button"
                            title={`[${el.index}] ${el.role}: ${el.name}`}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              void runCdpAction("click", { index: el.index }, `Clicking [${el.index}] ${el.name}...`);
                            }}
                            style={{
                              left: `${leftPct}%`,
                              top: `${topPct}%`,
                              width: `${widthPct}%`,
                              height: `${heightPct}%`,
                            }}
                            className={`absolute rounded-xs border-2 transition hover:bg-[#1a73e8]/20 ${
                              isInput ? "border-[#10b981]" : "border-[#f97316]"
                            }`}
                          >
                            <span
                              className={`absolute -top-3.5 -left-0.5 rounded-xs px-1 font-mono text-[9px] leading-tight font-bold text-white shadow-xs ${
                                isInput ? "bg-[#059669]" : "bg-[#ea580c]"
                              }`}
                            >
                              {el.index}
                            </span>
                          </button>
                        );
                      })
                    : null}

                  {isBusy ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[1px]">
                      <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#0f172a] shadow-lg">
                        <Loader2 className="h-4 w-4 animate-spin text-[#1a73e8]" />
                        {busyLabel}
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Optional 3-Node zkTLS Consensus Proof Banner */}
                {zkProof ? (
                  <div className="rounded-2xl border border-[#10b981]/40 bg-[#064e3b]/40 p-3 font-mono text-[11px] text-[#a7f3d0]">
                    <p className="font-sans text-xs font-semibold text-[#34d399]">
                      ✓ 3-Node zkTLS Consensus Verified ({zkProof.quorumAgreed} Geo-Distinct Nodes Agreed)
                    </p>
                    <p className="mt-1 break-all">DOM SHA-256: {zkProof.winningResponse.page.domSha256}</p>
                    <p className="break-all">
                      Groth16 zkTLS Commitment: {zkProof.winningResponse.zkTlsProof.transcriptFieldCommitment}
                    </p>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                {isBusy ? (
                  <>
                    <Loader2 className="h-10 w-10 animate-spin text-[#60a5fa]" />
                    <p className="mt-3 text-sm font-semibold text-white">{busyLabel}</p>
                  </>
                ) : (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1e293b] text-[#60a5fa]">
                      <Globe2 className="h-7 w-7" />
                    </div>
                    <h2 className="mt-4 text-xl font-semibold text-white">
                      Live Headless Chrome CDP AI Browser
                    </h2>
                    <p className="mt-2 max-w-md text-xs leading-relaxed text-[#94a3b8]">
                      Real JavaScript rendering, live 1280×720 screenshots, clickable{" "}
                      <strong className="text-white">browser-use [1..N] Set-of-Mark</strong> bounding boxes,{" "}
                      <strong className="text-white">Stagehand act() / observe() / extract()</strong>,{" "}
                      <strong className="text-white">Playwright-MCP AXTree</strong>, and zero-token{" "}
                      <strong className="text-white">Deterministic Replay</strong>.
                    </p>
                    <div className="mt-5 flex flex-wrap justify-center gap-2">
                      {SPEED_DIAL.slice(0, 4).map((s) => (
                        <button
                          key={s.url}
                          type="button"
                          onClick={() => void handleNavigate(s.url)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563eb]"
                        >
                          <Play className="h-3 w-3" />
                          Launch {s.title}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: 4-TAB AI AGENT CONTROL DECK (Act/Observe · AXTree · Markdown/JSON · Replay) */}
          <aside className="flex flex-col border-t border-[#e8eaed] bg-[#f8f9fa] lg:col-span-4 lg:border-t-0 lg:border-l">
            <div className="grid grid-cols-4 border-b border-[#dadce0] bg-white p-1 text-[11px] font-semibold">
              {(
                [
                  { id: "act", label: "Act / [N]", icon: MousePointerClick },
                  { id: "axtree", label: "AXTree", icon: Eye },
                  { id: "markdown", label: "MD / JSON", icon: FileText },
                  { id: "replay", label: `Replay (${snapshot?.recordedSteps.length ?? 0})`, icon: History },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = inspectorTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setInspectorTab(t.id)}
                    className={`flex items-center justify-center gap-1 rounded-lg py-2 transition ${
                      active ? "bg-[#e8f0fe] text-[#1a73e8]" : "text-[#5f6368] hover:bg-[#f1f3f4]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5">
              {/* TAB 1: STAGEHAND ACT() + BROWSER-USE [1..N] INTERACTIVE ELEMENTS */}
              {inspectorTab === "act" ? (
                <div className="space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (actInstruction.trim()) {
                        void runCdpAction("act", { instruction: actInstruction.trim() }, `Stagehand act("${actInstruction.trim()}")...`);
                        setActInstruction("");
                      }
                    }}
                    className="rounded-2xl border border-[#d2e3fc] bg-white p-3"
                  >
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1a73e8]">
                      <Sparkles className="h-3.5 w-3.5" />
                      Stagehand Natural-Language act()
                    </p>
                    <div className="mt-2 flex gap-1.5">
                      <input
                        type="text"
                        value={actInstruction}
                        onChange={(e) => setActInstruction(e.target.value)}
                        placeholder='e.g. "click More information" or "scroll down"'
                        className="flex-1 rounded-xl border border-[#dadce0] px-2.5 py-1.5 text-xs outline-none focus:border-[#1a73e8]"
                      />
                      <button
                        type="submit"
                        disabled={!snapshot || isBusy || !actInstruction.trim()}
                        className="rounded-xl bg-[#1a73e8] px-3 py-1.5 text-xs font-semibold text-white disabled:bg-[#dadce0]"
                      >
                        Act
                      </button>
                    </div>
                  </form>

                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#64748b]" />
                    <input
                      type="search"
                      value={elementFilter}
                      onChange={(e) => setElementFilter(e.target.value)}
                      placeholder="Stagehand observe(): filter [1..N] elements..."
                      className="w-full rounded-full border border-[#dadce0] bg-white py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[#1a73e8]"
                    />
                  </div>

                  <div className="max-h-[400px] space-y-1.5 overflow-y-auto pr-0.5">
                    {filteredElements.length === 0 ? (
                      <p className="rounded-xl bg-white p-4 text-center text-xs text-[#64748b]">
                        Open any webpage to see live indexed [1..N] clickable buttons, links &amp; inputs.
                      </p>
                    ) : (
                      filteredElements.map((el) => {
                        const isInput = el.tag === "input" || el.tag === "textarea";
                        return (
                          <div
                            key={el.index}
                            className="rounded-xl border border-[#e2e8f0] bg-white p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-white ${
                                    isInput ? "bg-[#059669]" : "bg-[#ea580c]"
                                  }`}
                                >
                                  [{el.index}]
                                </span>
                                <span className="truncate font-semibold text-[#0f172a]">{el.name}</span>
                              </div>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void runCdpAction("click", { index: el.index })}
                                className="shrink-0 rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[10px] font-semibold text-[#1a73e8] hover:bg-[#d2e3fc]"
                              >
                                Click
                              </button>
                            </div>
                            <p className="mt-0.5 truncate font-mono text-[10px] text-[#64748b]">
                              {el.role} · ({el.rect.x},{el.rect.y}) {el.href ? `→ ${el.href}` : ""}
                            </p>
                            {isInput ? (
                              <form
                                onSubmit={(ev) => {
                                  ev.preventDefault();
                                  const txt = typeDrafts[el.index] ?? "";
                                  if (txt) void runCdpAction("type", { index: el.index, text: txt, submit: true });
                                }}
                                className="mt-2 flex gap-1"
                              >
                                <input
                                  type="text"
                                  value={typeDrafts[el.index] ?? ""}
                                  onChange={(ev) => setTypeDrafts((p) => ({ ...p, [el.index]: ev.target.value }))}
                                  placeholder={el.placeholder || "Type text & press Enter..."}
                                  className="flex-1 rounded-lg border border-[#dadce0] px-2 py-1 text-[11px] outline-none focus:border-[#059669]"
                                />
                                <button
                                  type="submit"
                                  className="rounded-lg bg-[#059669] px-2 py-1 text-[10px] font-semibold text-white"
                                >
                                  <Send className="h-3 w-3" />
                                </button>
                              </form>
                            ) : null}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}

              {/* TAB 2: PLAYWRIGHT-MCP ACCESSIBILITY TREE (AXTree) */}
              {inspectorTab === "axtree" ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#0f172a]">Playwright-MCP Accessibility Tree</p>
                    <button
                      type="button"
                      disabled={!snapshot}
                      onClick={() => snapshot && copyContent("ax", snapshot.axTreeText)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-2.5 py-1 text-[10px] font-semibold"
                    >
                      {copiedId === "ax" ? <Check className="h-3 w-3 text-[#137333]" /> : <Copy className="h-3 w-3" />}
                      Copy AXTree
                    </button>
                  </div>
                  <p className="text-[11px] text-[#64748b]">
                    Token-optimized semantic DOM tree fed directly to LLMs instead of bloated raw HTML (~80% token
                    reduction).
                  </p>
                  <pre className="max-h-[440px] overflow-auto rounded-2xl bg-[#0f172a] p-3 font-mono text-[10px] leading-relaxed text-[#e2e8f0]">
                    {snapshot?.axTreeText || "// Open a webpage to capture its Accessibility Tree snapshot."}
                  </pre>
                </div>
              ) : null}

              {/* TAB 3: FIRECRAWL MARKDOWN + STAGEHAND SCHEMA JSON EXTRACTOR */}
              {inspectorTab === "markdown" ? (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-[#dadce0] bg-white p-3 space-y-2">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-[#0f172a]">
                      <Code2 className="h-3.5 w-3.5 text-[#1a73e8]" />
                      Stagehand / Firecrawl Structured JSON Extract
                    </p>
                    <input
                      type="text"
                      value={schemaFields}
                      onChange={(e) => setSchemaFields(e.target.value)}
                      className="w-full rounded-xl border border-[#dadce0] px-2.5 py-1.5 font-mono text-[11px]"
                    />
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={!snapshot || isBusy}
                        onClick={() => void handleRunSchemaExtract()}
                        className="flex-1 rounded-full bg-[#1a73e8] py-1.5 text-[11px] font-semibold text-white disabled:bg-[#dadce0]"
                      >
                        Extract JSON
                      </button>
                      <button
                        type="button"
                        disabled={!snapshot}
                        onClick={() =>
                          snapshot &&
                          downloadFile(`nexus-page-${Date.now()}.md`, snapshot.markdown, "text/markdown")
                        }
                        className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] px-3 py-1.5 text-[11px] font-semibold text-[#0f172a]"
                      >
                        <Download className="h-3 w-3" />
                        .MD
                      </button>
                    </div>
                  </div>

                  {extractedJson ? (
                    <pre className="max-h-52 overflow-auto rounded-2xl bg-[#0f172a] p-3 font-mono text-[10px] text-[#34d399]">
                      {JSON.stringify(extractedJson, null, 2)}
                    </pre>
                  ) : null}

                  <div>
                    <p className="mb-1 text-xs font-semibold text-[#0f172a]">Firecrawl-Style Clean LLM Markdown</p>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-2xl border border-[#dadce0] bg-white p-3 font-mono text-[10px] leading-relaxed text-[#334155]">
                      {snapshot?.markdown || "# Clean Markdown output appears here after rendering a page."}
                    </pre>
                  </div>
                </div>
              ) : null}

              {/* TAB 4: BROWSER-USE / LIGHTPANDA DETERMINISTIC REPLAY */}
              {inspectorTab === "replay" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#0f172a]">Recorded Action History</p>
                    <button
                      type="button"
                      disabled={!snapshot || snapshot.recordedSteps.length === 0 || isBusy}
                      onClick={() => void handleDeterministicReplay()}
                      className="inline-flex items-center gap-1 rounded-full bg-[#137333] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0d5926] disabled:bg-[#dadce0]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Replay (0 Tokens)
                    </button>
                  </div>
                  <p className="text-[11px] text-[#64748b]">
                    Inspired by <strong>browser-use</strong> <code>AgentHistoryList</code> &amp;{" "}
                    <strong>Lightpanda</strong> PandaScripts: re-run recorded browser steps deterministically without
                    re-invoking an LLM.
                  </p>

                  <div className="space-y-2">
                    {(snapshot?.recordedSteps ?? []).length === 0 ? (
                      <p className="rounded-xl bg-white p-4 text-center text-xs text-[#64748b]">
                        Navigate, click, type, or scroll to record replayable agent actions.
                      </p>
                    ) : (
                      (snapshot?.recordedSteps ?? []).map((st) => (
                        <div key={st.stepIndex} className="rounded-xl border border-[#e2e8f0] bg-white p-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[10px] font-bold text-[#1a73e8]">
                              STEP #{st.stepIndex} · {st.action.toUpperCase()}
                            </span>
                            <span className="font-mono text-[10px] text-[#137333]">{st.latencyMs}ms</span>
                          </div>
                          <p className="mt-1 font-medium text-[#0f172a]">{st.detail}</p>
                          <p className="mt-0.5 truncate font-mono text-[10px] text-[#64748b]">
                            DOM SHA-256: {st.domSha256.slice(0, 20)}...
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
