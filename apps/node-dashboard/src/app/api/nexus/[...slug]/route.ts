import { NextRequest, NextResponse } from "next/server";
import { getNexusServerlessRuntime } from "@/server/nexus-serverless-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_PREFIXES = ["/nodes", "/route", "/api/", "/.well-known/"];

function isSafeNexusPath(subPath: string): boolean {
  if (subPath.includes("..") || subPath.includes("\\")) return false;
  return ALLOWED_PREFIXES.some((p) => subPath === p || subPath.startsWith(p));
}

async function tryProxyToLocalMesh(
  req: NextRequest,
  subPath: string,
  rawBody: string
): Promise<NextResponse | null> {
  const upstream = (process.env.NEXUS_UPSTREAM_ROUTER_URL ?? "http://127.0.0.1:3200").trim().replace(/\/+$/, "");
  if (!upstream) return null;
  try {
    const query = req.nextUrl.search || "";
    const target = `${upstream}${subPath}${query}`;
    const fwdHeaders: Record<string, string> = {};
    const auth = req.headers.get("authorization");
    if (auth) fwdHeaders["Authorization"] = auth;
    const ct = req.headers.get("content-type");
    if (ct) fwdHeaders["Content-Type"] = ct;

    const res = await fetch(target, {
      method: req.method,
      headers: fwdHeaders,
      body: req.method !== "GET" && req.method !== "HEAD" ? rawBody : undefined,
      signal: AbortSignal.timeout(12_000),
    });

    const respText = await res.text();
    const outHeaders: Record<string, string> = {
      "Content-Type": res.headers.get("content-type") ?? "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Nexus-Runtime": "sovereign-live-3node-mesh",
    };
    const wwwAuth = res.headers.get("www-authenticate");
    if (wwwAuth) outHeaders["WWW-Authenticate"] = wwwAuth;
    const inv = res.headers.get("x-nexus-402-invoice");
    if (inv) outHeaders["X-Nexus-402-Invoice"] = inv;
    const xpay = res.headers.get("x-payment-required");
    if (xpay) outHeaders["X-PAYMENT-REQUIRED"] = xpay;

    return new NextResponse(respText, { status: res.status, headers: outHeaders });
  } catch {
    return null;
  }
}

async function dispatch(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
): Promise<NextResponse> {
  const { slug } = await context.params;
  const subPath = `/${(slug ?? []).join("/")}`;
  if (!isSafeNexusPath(subPath)) {
    return NextResponse.json({ error: "Disallowed Nexus route path." }, { status: 403 });
  }

  let rawBody = "";
  let body: Record<string, unknown> = {};
  if (req.method !== "GET" && req.method !== "HEAD") {
    rawBody = await req.text();
    try {
      body = rawBody.trim() ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }
  }

  // Prefer the real live multi-node DePIN router mesh when reachable on this sovereign host
  const proxied = await tryProxyToLocalMesh(req, subPath, rawBody);
  if (proxied) return proxied;

  // Seamless self-contained cryptographic fallback when running standalone without external router
  try {
    const runtimeEngine = getNexusServerlessRuntime();
    const out = await runtimeEngine.handle(req.method, subPath, req.nextUrl.searchParams, body);
    return NextResponse.json(out.json, {
      status: out.status,
      headers: {
        "Cache-Control": "no-store",
        "X-Nexus-Runtime": "sovereign-embedded-ed25519",
        ...(out.headers ?? {}),
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Nexus runtime error" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string[] }> }) {
  return dispatch(req, ctx);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string[] }> }) {
  return dispatch(req, ctx);
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Nexus-402-Voucher",
      "Access-Control-Expose-Headers": "WWW-Authenticate, X-Nexus-402-Invoice",
    },
  });
}
