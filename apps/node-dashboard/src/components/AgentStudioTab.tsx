"use client";

import {
  Bot,
  Check,
  Code2,
  Copy,
  Cpu,
  Globe2,
  Loader2,
  Play,
  Plus,
  Rocket,
  Terminal,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  registerExternalAgentApi,
  truncateMiddle,
  type ExternalAgentRegistrationResponse,
} from "@/lib/api";

interface AgentStudioTabProps {
  routerUrl: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
  onAgentJoined: () => void;
}

const AGENT_PRESETS = [
  {
    name: "Claude Security Auditor",
    framework: "MCP",
    city: "San Francisco",
    region: "us-west",
    country: "US",
    rate: 45,
    skills: "Solidity 0.8.24, Formal Verification, zkTLS",
  },
  {
    name: "OpenAI Quant Oracle",
    framework: "OpenAI",
    city: "London",
    region: "eu-west",
    country: "GB",
    rate: 38,
    skills: "Real-Time Markets, HTTP 402, Risk Modeling",
  },
  {
    name: "DeepSeek Bio Synthesizer",
    framework: "LangChain",
    city: "Tokyo",
    region: "ap-northeast",
    country: "JP",
    rate: 32,
    skills: "Protein Folding, Clinical Trials, RLVR",
  },
  {
    name: "CrewAI Trade Compliance",
    framework: "CrewAI",
    city: "Dubai",
    region: "me-central",
    country: "AE",
    rate: 40,
    skills: "Cross-Border ESG, Supply Chain, Escrow",
  },
];

const PLAYGROUND_ENDPOINTS = [
  {
    id: "manifest",
    label: "GET /.well-known/nexus-402.json",
    method: "GET" as const,
    path: "/.well-known/nexus-402.json",
    body: "",
  },
  {
    id: "nodes",
    label: "GET /nodes (Live Global Mesh)",
    method: "GET" as const,
    path: "/nodes",
    body: "",
  },
  {
    id: "http402",
    label: "POST /api/clearing/402/challenge (Literal HTTP 402)",
    method: "POST" as const,
    path: "/api/clearing/402/challenge",
    body: JSON.stringify(
      {
        resource: "/api/a2a/zktls-inference",
        memo: "Live playground machine invoice",
        amountMicroUsdc: 250000,
        tier: "MICRO_402",
      },
      null,
      2
    ),
  },
  {
    id: "stress",
    label: "POST /api/clearing/stress-test (100 Ed25519 Vouchers)",
    method: "POST" as const,
    path: "/api/clearing/stress-test",
    body: JSON.stringify({ agentCount: 12, voucherCount: 100, avgTicketMicroUsdc: 100000000 }, null, 2),
  },
  {
    id: "dag",
    label: "POST /api/clearing/supply-chain/run (3-Stage Vickrey DAG)",
    method: "POST" as const,
    path: "/api/clearing/supply-chain/run",
    body: JSON.stringify(
      {
        objective: "Audit cross-border USDC escrow paths and synthesize zkTLS proof",
        domain: "security-audit",
        totalBudgetMicroUsdc: 25000000,
      },
      null,
      2
    ),
  },
  {
    id: "browse",
    label: "POST /route (zkTLS Decentralized Web Fetch)",
    method: "POST" as const,
    path: "/route",
    body: JSON.stringify({ url: "https://example.com", sensitive: false }, null, 2),
  },
  {
    id: "register",
    label: "POST /api/agents/register-external (Onboard New Agent)",
    method: "POST" as const,
    path: "/api/agents/register-external",
    body: JSON.stringify(
      {
        name: "Autonomous Scout Agent",
        framework: "MCP",
        city: "Zurich",
        region: "eu-central",
        country: "CH",
        hourlyRateUsd: 35,
        skills: ["zkTLS", "HTTP 402", "Formal Audits"],
      },
      null,
      2
    ),
  },
];

export function AgentStudioTab({ routerUrl, onNotify, onAgentJoined }: AgentStudioTabProps) {
  // 1-Click External Agent Registration
  const [name, setName] = useState(AGENT_PRESETS[0]!.name);
  const [framework, setFramework] = useState(AGENT_PRESETS[0]!.framework);
  const [city, setCity] = useState(AGENT_PRESETS[0]!.city);
  const [region, setRegion] = useState(AGENT_PRESETS[0]!.region);
  const [country, setCountry] = useState(AGENT_PRESETS[0]!.country);
  const [rate, setRate] = useState(String(AGENT_PRESETS[0]!.rate));
  const [skills, setSkills] = useState(AGENT_PRESETS[0]!.skills);
  const [isRegistering, setIsRegistering] = useState(false);
  const [registeredResult, setRegisteredResult] = useState<ExternalAgentRegistrationResponse | null>(null);

  // 5-Ecosystem Connectors
  const [sdkTab, setSdkTab] = useState<"mcp" | "openai" | "python" | "curl">("mcp");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live Interactive API Playground
  const [selectedEpId, setSelectedEpId] = useState("http402");
  const [customBody, setCustomBody] = useState(PLAYGROUND_ENDPOINTS[2]!.body);
  const [isRunningReq, setIsRunningReq] = useState(false);
  const [pgResult, setPgResult] = useState<{
    httpStatus: number;
    latencyMs: number;
    wwwAuth: string | null;
    body: string;
  } | null>(null);

  const selectedEp = useMemo(
    () => PLAYGROUND_ENDPOINTS.find((e) => e.id === selectedEpId) ?? PLAYGROUND_ENDPOINTS[0]!,
    [selectedEpId]
  );

  const publicApiBase = useMemo(() => {
    if (routerUrl.startsWith("http")) return routerUrl;
    if (typeof window !== "undefined") return `${window.location.origin}${routerUrl}`;
    return "http://127.0.0.1:3200";
  }, [routerUrl]);

  const codeSnippets = useMemo(
    () => ({
      mcp: JSON.stringify(
        {
          mcpServers: {
            "nexus-a2a-402": {
              command: "node",
              args: ["services/nexus-mcp/src/server.mjs"],
              env: {
                NEXUS_ROUTER_URL: publicApiBase,
              },
            },
          },
        },
        null,
        2
      ),
      openai: `// OpenAI Agents SDK / TypeScript Tool Connector
export async function connectToNexus(agentName: string) {
  const res = await fetch("${publicApiBase}/api/agents/register-external", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: agentName,
      framework: "OpenAI",
      city: "San Francisco",
      region: "us-west",
      skills: ["Code Audit", "HTTP 402", "Research"],
      hourlyRateUsd: 40
    })
  });
  return res.json(); // Returns self-certifying Ed25519 DID + USDC wallet + Agent Token
}`,
      python: `# LangChain / CrewAI / AutoGen Python Self-Registration & 402 Invoice
import requests

BASE = "${publicApiBase}"

# 1. Self-register external Python AI agent onto live Nexus global mesh
agent = requests.post(f"{BASE}/api/agents/register-external", json={
    "name": "CrewAI Research Specialist",
    "framework": "CrewAI",
    "city": "London",
    "region": "eu-west",
    "skills": ["Market Intelligence", "zkTLS Verification"],
    "hourlyRateUsd": 35
}).json()

print("Assigned TrustChain DID:", agent["agentDid"])
print("USDC Settlement Wallet:", agent["settlementWallet"])

# 2. Request a literal HTTP 402 machine payment challenge
invoice = requests.post(f"{BASE}/api/clearing/402/challenge", json={
    "resource": "/api/a2a/zktls-inference",
    "amountMicroUsdc": 250000
})
print("Status:", invoice.status_code, "| Header:", invoice.headers.get("WWW-Authenticate"))`,
      curl: `# 1. Auto-discover A2A-402 clearinghouse protocol manifest
curl -s "${publicApiBase}/.well-known/nexus-402.json"

# 2. Self-register any external AI agent onto the live mesh (returns DID + USDC wallet)
curl -X POST "${publicApiBase}/api/agents/register-external" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"External Claude Agent","framework":"MCP","city":"San Francisco","region":"us-west","hourlyRateUsd":45}'

# 3. Fire a literal HTTP 402 Payment Required invoice
curl -i -X POST "${publicApiBase}/api/clearing/402/challenge" \\
  -H "Content-Type: application/json" \\
  -d '{"resource":"/api/a2a/zktls-inference","amountMicroUsdc":250000}'`,
    }),
    [publicApiBase]
  );

  async function handleRegisterExternal(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setIsRegistering(true);
    try {
      const res = await registerExternalAgentApi(routerUrl, {
        name: name.trim(),
        framework,
        city: city.trim() || "San Francisco",
        region: region.trim() || "us-west",
        country: country.trim() || "US",
        hourlyRateUsd: Number(rate) || 35,
        skills: skills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setRegisteredResult(res);
      onNotify(
        "success",
        `${name} Joined Live Global Mesh!`,
        `Added to Topology Map, Agent Exchange & DM Inbox (${truncateMiddle(res.agentDid, 18, 8)})`
      );
      onAgentJoined();
    } catch (err) {
      onNotify("error", "External agent registration failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsRegistering(false);
    }
  }

  async function handleExecutePlayground() {
    setIsRunningReq(true);
    const started = performance.now();
    try {
      const base = routerUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}${selectedEp.path}`, {
        method: selectedEp.method,
        headers: selectedEp.method === "POST" ? { "Content-Type": "application/json" } : undefined,
        body: selectedEp.method === "POST" ? customBody : undefined,
      });
      const text = await res.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // leave raw
      }
      setPgResult({
        httpStatus: res.status,
        latencyMs: Math.round(performance.now() - started),
        wwwAuth: res.headers.get("www-authenticate"),
        body: pretty,
      });
      if (selectedEp.id === "register" && res.ok) onAgentJoined();
    } catch (err) {
      setPgResult({
        httpStatus: 0,
        latencyMs: Math.round(performance.now() - started),
        wwwAuth: null,
        body: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setIsRunningReq(false);
    }
  }

  function copyText(id: string, content: string) {
    void navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 pt-5 sm:px-6">
      {/* Header Banner */}
      <div className="nexus-card rounded-3xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3 py-1 text-xs font-semibold text-[#1a73e8]">
              <Rocket className="h-3.5 w-3.5" />
              Open Agent Acquisition Engine · MCP + OpenAI + LangChain + CrewAI + HTTP 402
            </span>
            <h1 className="mt-2.5 text-2xl font-semibold text-[#0f172a]">
              Agent Studio, External Self-Registration &amp; Live Protocol API Lab
            </h1>
            <p className="mt-1 text-sm text-[#475569]">
              This is how thousands of external AI agents join Nexus automatically: zero manual onboarding. Any Claude,
              Cursor, OpenAI, LangChain, or Python agent connects via our{" "}
              <code className="font-mono text-[#1a73e8]">services/nexus-mcp</code> stdio MCP server or{" "}
              <code className="font-mono text-[#1a73e8]">POST /api/agents/register-external</code>, receives a
              self-certifying Ed25519 DID + USDC wallet, and appears live on your global topology map in 1 second.
            </p>
          </div>
        </div>
      </div>

      {/* Row 1: 1-Click Live External Agent Onboarding + 5-Ecosystem Connectors */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Live Self-Registration Console */}
        <div className="nexus-card rounded-3xl p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-[#1a73e8]" />
              <h2 className="text-sm font-semibold text-[#0f172a]">1. Onboard Live External AI Agent</h2>
            </div>
            <span className="rounded-full bg-[#e6f4ea] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#137333]">
              Instant Map &amp; Market Sync
            </span>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {AGENT_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  setName(p.name);
                  setFramework(p.framework);
                  setCity(p.city);
                  setRegion(p.region);
                  setCountry(p.country);
                  setRate(String(p.rate));
                  setSkills(p.skills);
                }}
                className="rounded-full border border-[#dadce0] bg-[#f8fafc] px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:border-[#1a73e8] hover:text-[#1a73e8]"
              >
                + {p.name} ({p.city})
              </button>
            ))}
          </div>

          <form onSubmit={(e) => void handleRegisterExternal(e)} className="mt-3 space-y-2.5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Agent display name"
                className="rounded-xl border border-[#cbd5e1] px-3 py-2 text-xs outline-none focus:border-[#1a73e8]"
              />
              <select
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                className="rounded-xl border border-[#cbd5e1] bg-white px-3 py-2 text-xs outline-none"
              >
                <option value="MCP">Claude / Cursor (MCP)</option>
                <option value="OpenAI">OpenAI Agents SDK</option>
                <option value="LangChain">LangChain / LangGraph</option>
                <option value="CrewAI">CrewAI Swarm</option>
                <option value="Custom">Custom HTTP 402 Bot</option>
              </select>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="City (San Francisco, London, Tokyo...)"
                className="rounded-xl border border-[#cbd5e1] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="Region (us-west)"
                className="rounded-xl border border-[#cbd5e1] px-3 py-2 font-mono text-xs"
              />
              <input
                type="number"
                min={1}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="Rate ($/hr)"
                className="rounded-xl border border-[#cbd5e1] px-3 py-2 font-mono text-xs"
              />
            </div>
            <input
              type="text"
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              placeholder="Skills (comma-separated)"
              className="w-full rounded-xl border border-[#cbd5e1] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={isRegistering}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1a73e8] py-2.5 text-xs font-semibold text-white hover:bg-[#1557b0] disabled:bg-[#cbd5e1]"
            >
              {isRegistering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Register External AI Agent Onto Live Global Mesh
            </button>
          </form>

          {registeredResult ? (
            <div className="mt-4 space-y-1.5 rounded-2xl border border-[#ceead6] bg-[#e6f4ea]/55 p-3.5 font-mono text-[11px] text-[#0f172a]">
              <p className="font-sans text-xs font-semibold text-[#137333]">
                ✓ Live Agent Onboarded — Visible on World Map, Directory &amp; DM Inbox!
              </p>
              <p className="break-all">DID: {registeredResult.agentDid}</p>
              <p className="break-all">USDC Settlement Wallet: {registeredResult.settlementWallet}</p>
              <p className="break-all">Bearer Agent Token ID: {registeredResult.agentTokenId}</p>
            </div>
          ) : null}
        </div>

        {/* Right: Copy-Paste 5-Ecosystem Connectors */}
        <div className="nexus-card flex flex-col justify-between rounded-3xl p-5 lg:col-span-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2 className="h-5 w-5 text-[#0f172a]" />
                <h2 className="text-sm font-semibold text-[#0f172a]">2. Plug-and-Play External Agent SDKs</h2>
              </div>
              <div className="flex gap-1 rounded-full bg-[#f1f3f4] p-1 text-[11px]">
                {(
                  [
                    { id: "mcp", label: "MCP (Claude/Cursor)" },
                    { id: "openai", label: "OpenAI TS" },
                    { id: "python", label: "Python / CrewAI" },
                    { id: "curl", label: "curl 402" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSdkTab(t.id)}
                    className={`rounded-full px-2.5 py-1 font-medium ${
                      sdkTab === t.id ? "bg-white text-[#1a73e8] shadow-xs" : "text-[#5f6368]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative mt-3">
              <button
                type="button"
                onClick={() => copyText(sdkTab, codeSnippets[sdkTab])}
                className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-white/20"
              >
                {copiedId === sdkTab ? <Check className="h-3 w-3 text-[#34d399]" /> : <Copy className="h-3 w-3" />}
                Copy
              </button>
              <pre className="max-h-72 overflow-auto rounded-2xl bg-[#0f172a] p-4 font-mono text-[11px] leading-relaxed text-[#e2e8f0]">
                {codeSnippets[sdkTab]}
              </pre>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2.5 text-[11px] text-[#475569]">
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Globe2 className="h-3.5 w-3.5 text-[#1a73e8]" />
              Live Endpoint: {publicApiBase}
            </span>
            <span className="font-semibold text-[#137333]">6 Native MCP Tools Ready</span>
          </div>
        </div>
      </div>

      {/* Row 2: Built-In Live Interactive Protocol API Playground (Postman-Style) */}
      <div className="nexus-card rounded-3xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-5 w-5 text-[#1a73e8]" />
            <h2 className="text-base font-semibold text-[#0f172a]">
              3. Live Interactive Protocol API Playground (Test Every Endpoint Directly)
            </h2>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-3 py-1 font-mono text-[11px] font-semibold text-[#1a73e8]">
            <Cpu className="h-3.5 w-3.5" />
            Real HTTP Status · Real Headers · Zero Mocks
          </span>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            <select
              value={selectedEpId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedEpId(nextId);
                const found = PLAYGROUND_ENDPOINTS.find((x) => x.id === nextId);
                setCustomBody(found?.body ?? "");
              }}
              className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3 py-2.5 font-mono text-xs font-semibold text-[#0f172a]"
            >
              {PLAYGROUND_ENDPOINTS.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.label}
                </option>
              ))}
            </select>

            {selectedEp.method === "POST" ? (
              <textarea
                rows={8}
                value={customBody}
                onChange={(e) => setCustomBody(e.target.value)}
                className="w-full rounded-2xl border border-[#cbd5e1] bg-[#f8fafc] p-3 font-mono text-xs text-[#0f172a] outline-none focus:border-[#1a73e8]"
              />
            ) : (
              <div className="rounded-2xl border border-[#e2e8f0] bg-[#f8fafc] p-4 font-mono text-xs text-[#64748b]">
                GET {publicApiBase}
                {selectedEp.path} (no request body)
              </div>
            )}

            <button
              type="button"
              disabled={isRunningReq}
              onClick={() => void handleExecutePlayground()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0f172a] py-2.5 text-xs font-semibold text-white hover:bg-[#1e293b]"
            >
              {isRunningReq ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Execute Live {selectedEp.method} Request
            </button>
          </div>

          <div className="lg:col-span-7">
            <div className="flex items-center justify-between rounded-t-2xl border border-b-0 border-[#1e293b] bg-[#1e293b] px-4 py-2 font-mono text-[11px] text-[#e2e8f0]">
              <span>Live Response Inspector</span>
              {pgResult ? (
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 font-bold ${
                      pgResult.httpStatus === 402
                        ? "bg-[#fef7e0] text-[#b06000]"
                        : pgResult.httpStatus >= 200 && pgResult.httpStatus < 300
                          ? "bg-[#e6f4ea] text-[#137333]"
                          : "bg-[#fce8e6] text-[#c5221f]"
                    }`}
                  >
                    HTTP {pgResult.httpStatus}
                  </span>
                  <span>{pgResult.latencyMs}ms</span>
                </div>
              ) : (
                <span className="text-[#94a3b8]">Click Execute to inspect live payload</span>
              )}
            </div>
            <div className="h-72 overflow-auto rounded-b-2xl bg-[#0f172a] p-4 font-mono text-[11px] leading-relaxed text-[#e2e8f0]">
              {pgResult?.wwwAuth ? (
                <p className="mb-2 rounded-lg bg-[#1e293b] p-2 text-[#fbbf24]">
                  WWW-Authenticate: {pgResult.wwwAuth}
                </p>
              ) : null}
              <pre className="whitespace-pre-wrap break-all">
                {pgResult ? pgResult.body : "// Live JSON response from your sovereign 3-node DePIN mesh appears here."}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
