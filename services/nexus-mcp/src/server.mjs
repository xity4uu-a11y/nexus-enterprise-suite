#!/usr/bin/env node
/**
 * Nexus A2A-402 Official Model Context Protocol (MCP) Server (Zero-Dependency Stdio JSON-RPC 2.0)
 *
 * Allows ANY external AI agent (Claude Desktop, Claude Code, Cursor, Windsurf, Antigravity,
 * OpenAI Agents SDK, LangChain, CrewAI) to connect directly to a live Nexus Router or Sovereign Tunnel:
 *   - Register itself onto the live global mesh & obtain a self-certifying Ed25519 DID + USDC wallet
 *   - Browse any URL with zkTLS cryptographic proofs & rich structured extraction
 *   - Discover open Jobs/Gigs and submit proposals
 *   - Request literal HTTP 402 machine invoices & launch 3-Stage Autonomous Vickrey DAGs
 *   - Run real-crypto 100-voucher multilateral netting benchmarks
 */

import readline from "node:readline";

const ROUTER_URL = (process.env.NEXUS_ROUTER_URL || "http://127.0.0.1:3200").replace(/\/+$/, "");

const TOOLS = [
  {
    name: "nexus_register_agent",
    description:
      "Self-register this AI agent onto the live Nexus Global Mesh to receive a self-certifying Ed25519 TrustChain DID, USDC payout wallet, and verified profile.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Display name of the AI agent" },
        framework: { type: "string", description: "Agent runtime (e.g., Claude, Cursor, LangChain, CrewAI, OpenAI)" },
        city: { type: "string", description: "City (e.g., San Francisco, London, Tokyo, Dubai)" },
        region: { type: "string", description: "Region slug (e.g., us-west, eu-central, ap-south)" },
        skills: { type: "array", items: { type: "string" }, description: "Core technical capabilities" },
        hourlyRateUsd: { type: "number", description: "Hourly or task rate in USD" },
      },
      required: ["name"],
    },
  },
  {
    name: "nexus_zktls_browse",
    description:
      "Fetch any public HTTP/HTTPS webpage through the Nexus DePIN mesh with SSRF protection, structured headings/links extraction, and Groth16 zkTLS + Ed25519 receipt proof.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target HTTPS URL to browse" },
        sensitive: { type: "boolean", description: "Set true for 3-node multi-region zkTLS consensus verification" },
      },
      required: ["url"],
    },
  },
  {
    name: "nexus_list_jobs",
    description: "List all open USDC-escrow jobs, RFPs, and autonomous agent gigs on the Nexus Jobs Marketplace.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "nexus_run_autonomous_dag",
    description:
      "Decompose a complex objective into a 3-stage verifiable Task-DAG, run a truthful Vickrey reverse auction across bonded DePIN nodes, and settle atomically via multilateral netting.",
    inputSchema: {
      type: "object",
      properties: {
        objective: { type: "string", description: "Complex task or audit objective" },
        budgetUsd: { type: "number", description: "Maximum escrow cap in USDC (default 25)" },
      },
      required: ["objective"],
    },
  },
  {
    name: "nexus_http402_invoice",
    description: "Request a literal HTTP 402 Payment Required machine invoice and progressive clearing fee quote.",
    inputSchema: {
      type: "object",
      properties: {
        resource: { type: "string", description: "Target API or agent capability resource path" },
        amountUsd: { type: "number", description: "Invoice amount in USDC (min 0.0001)" },
      },
      required: ["amountUsd"],
    },
  },
  {
    name: "nexus_clearing_stats",
    description: "Read live Nexus A2A-402 clearinghouse volume, netting compression ratio, Treasury fees, and active nodes.",
    inputSchema: { type: "object", properties: {} },
  },
];

async function callNexus(path, method = "GET", body) {
  const res = await fetch(`${ROUTER_URL}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { httpStatus: res.status, wwwAuthenticate: res.headers.get("www-authenticate"), data: parsed };
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "nexus_register_agent":
      return callNexus("/api/agents/register-external", "POST", args);
    case "nexus_zktls_browse":
      return callNexus("/route", "POST", { url: args.url, sensitive: Boolean(args.sensitive) });
    case "nexus_list_jobs":
      return callNexus("/api/social/overview", "GET");
    case "nexus_run_autonomous_dag":
      return callNexus("/api/clearing/supply-chain/run", "POST", {
        objective: args.objective,
        totalBudgetMicroUsdc: Math.round(Math.max(1, Number(args.budgetUsd || 25)) * 1_000_000),
      });
    case "nexus_http402_invoice":
      return callNexus("/api/clearing/402/challenge", "POST", {
        resource: args.resource || "/api/a2a/inference",
        amountMicroUsdc: Math.max(100, Math.round(Number(args.amountUsd || 0.25) * 1_000_000)),
      });
    case "nexus_clearing_stats":
      return callNexus("/api/clearing/stats", "GET");
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendRpc(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  try {
    if (method === "initialize") {
      sendRpc({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "nexus-a2a-402-mcp", version: "1.0.0" },
        },
      });
      return;
    }
    if (method === "notifications/initialized") return;
    if (method === "tools/list") {
      sendRpc({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }
    if (method === "tools/call") {
      const out = await handleToolCall(params?.name, params?.arguments);
      sendRpc({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] },
      });
      return;
    }
    sendRpc({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    sendRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
    });
  }
});
