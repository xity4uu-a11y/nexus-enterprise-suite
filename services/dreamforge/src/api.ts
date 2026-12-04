import crypto from "node:crypto";
import http from "node:http";
import { renderDreamForgeDashboardHtml } from "./dashboard";
import { DreamForgeEngine, DreamForgeError } from "./forge";
import { renderDreamForgeMetrics } from "./metrics";
import type { DatasetProvenanceManifest, IssueLicenseInput, RunSimulationInput } from "./types";

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 512_000): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) throw new DreamForgeError("PAYLOAD_TOO_LARGE", "Request body too large.", 413);
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new DreamForgeError("INVALID_JSON", "Malformed JSON request body.", 400);
  }
}

function checkToken(req: http.IncomingMessage, expectedToken?: string, altHeader?: string): boolean {
  const expected = expectedToken?.trim();
  if (!expected) return true;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ") && constantTimeMatch(auth.slice(7).trim(), expected)) return true;
  if (altHeader) {
    const val = req.headers[altHeader];
    if (typeof val === "string" && constantTimeMatch(val.trim(), expected)) return true;
  }
  return false;
}

export interface DreamForgeServerOptions {
  apiToken?: string;
  metricsToken?: string;
}

export function createDreamForgeServer(engine: DreamForgeEngine, options?: DreamForgeServerOptions): http.Server {
  const apiToken = options?.apiToken ?? process.env.DREAMFORGE_API_TOKEN;
  const metricsToken = options?.metricsToken ?? process.env.METRICS_TOKEN;

  return http.createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const parsed = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const pathname = parsed.pathname;

      if (method === "GET" && pathname === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
        });
        res.end(renderDreamForgeDashboardHtml());
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        const audit = await engine.verifyAuditChain();
        sendJson(res, 200, {
          status: audit.valid ? "healthy" : "degraded",
          platform: "DreamForge",
          platformNumber: 7,
          backend: engine.store.backend,
          signerKeyId: engine.signer.keyId,
          auditChainValid: audit.valid,
          auditEntries: audit.checkedEntries,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/metrics") {
        if (!checkToken(req, metricsToken, "x-metrics-token")) {
          sendJson(res, 401, { error: "Unauthorized metrics scrape" });
          return;
        }
        res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
        res.end(await renderDreamForgeMetrics(engine));
        return;
      }

      if (pathname.startsWith("/api/v1/")) {
        if (!checkToken(req, apiToken, "x-dreamforge-api-key")) {
          sendJson(res, 401, { error: "Unauthorized DreamForge API request" });
          return;
        }
      }

      if (method === "GET" && pathname === "/api/v1/overview") {
        sendJson(res, 200, await engine.getOverview());
        return;
      }

      if (method === "GET" && pathname === "/api/v1/audit/verify") {
        sendJson(res, 200, await engine.verifyAuditChain());
        return;
      }

      if (method === "POST" && pathname === "/api/v1/simulations") {
        const body = await readJsonBody<RunSimulationInput>(req);
        const dataset = await engine.runSimulationJob(body);
        const { allEpisodesJson: _omit, ...publicDs } = dataset;
        sendJson(res, 201, publicDs);
        return;
      }

      if (method === "GET" && pathname === "/api/v1/datasets") {
        const datasets = await engine.store.listDatasets(100);
        sendJson(res, 200, { datasets: datasets.map(({ allEpisodesJson: _omit, ...rest }) => rest) });
        return;
      }

      const dsMatch = pathname.match(/^\/api\/v1\/datasets\/([^/]+)$/);
      if (method === "GET" && dsMatch?.[1]) {
        const ds = await engine.store.getDataset(decodeURIComponent(dsMatch[1]));
        if (!ds) {
          sendJson(res, 404, { error: "Dataset not found" });
          return;
        }
        const { allEpisodesJson: _omit, ...publicDs } = ds;
        sendJson(res, 200, publicDs);
        return;
      }

      const exportMatch = pathname.match(/^\/api\/v1\/datasets\/([^/]+)\/export\.jsonl$/);
      if (method === "GET" && exportMatch?.[1]) {
        const requesterDid = parsed.searchParams.get("buyerDid") ?? undefined;
        const jsonl = await engine.exportDatasetJsonl(decodeURIComponent(exportMatch[1]), requesterDid);
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(jsonl);
        return;
      }

      const licMatch = pathname.match(/^\/api\/v1\/datasets\/([^/]+)\/license$/);
      if (method === "POST" && licMatch?.[1]) {
        const body = await readJsonBody<IssueLicenseInput>(req);
        const lic = await engine.issueLicense(decodeURIComponent(licMatch[1]), body);
        sendJson(res, 201, lic);
        return;
      }

      const pinMatch = pathname.match(/^\/api\/v1\/datasets\/([^/]+)\/pin$/);
      if (method === "POST" && pinMatch?.[1]) {
        const pin = await engine.pinDatasetToIpfs(decodeURIComponent(pinMatch[1]));
        sendJson(res, 200, pin);
        return;
      }

      const signedUrlMatch = pathname.match(/^\/api\/v1\/datasets\/([^/]+)\/signed-url$/);
      if (method === "POST" && signedUrlMatch?.[1]) {
        const body = await readJsonBody<{ buyerDid: string; ttlSeconds?: number; maxDownloads?: number }>(req);
        const hostBase = `http://${req.headers.host ?? "127.0.0.1:3007"}`;
        const out = await engine.createSignedDownloadUrl(decodeURIComponent(signedUrlMatch[1]), {
          buyerDid: body.buyerDid,
          ttlSeconds: body.ttlSeconds,
          maxDownloads: body.maxDownloads,
          cdnBaseUrl: hostBase,
        });
        sendJson(res, 200, out);
        return;
      }

      const cdnMatch = pathname.match(/^\/cdn\/datasets\/([^/]+)$/);
      if (method === "GET" && cdnMatch?.[1]) {
        const cidV1 = decodeURIComponent(cdnMatch[1]);
        const token = parsed.searchParams.get("token") ?? "";
        const dl = await engine.downloadViaSignedCdn(cidV1, token);
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "private, no-store",
          "X-IPFS-CID": cidV1,
          "X-DreamForge-Dataset": dl.datasetId,
          "X-DreamForge-License": dl.licenseId,
          "X-DreamForge-Downloads-Remaining": String(dl.downloadsRemaining),
        });
        res.end(dl.content);
        return;
      }

      if (method === "POST" && pathname === "/api/v1/provenance/verify") {
        const body = await readJsonBody<{ manifest?: DatasetProvenanceManifest; expectedPublicKeyHex?: string }>(req);
        if (!body.manifest) {
          sendJson(res, 400, { error: "manifest object is required" });
          return;
        }
        sendJson(res, 200, engine.verifyManifest(body.manifest, body.expectedPublicKeyHex));
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof DreamForgeError) {
        sendJson(res, err.statusCode, { error: err.message, code: err.code });
        return;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal server error" });
    }
  });
}
