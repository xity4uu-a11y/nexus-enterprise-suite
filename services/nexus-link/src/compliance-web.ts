import crypto from "node:crypto";
import type { NexusLinkSigner } from "./crypto";

/**
 * Compliant & Account-Safe Enterprise Web Access Policy Module for Nexus Link.
 *
 * Keeps enterprise agents strictly inside legal boundaries and protects customer accounts:
 *  1. `robots.txt` & `Crawl-delay` Policy Checker (cached per origin).
 *  2. Transparent Cryptographic Agent Identity Headers (Ed25519 signed request metadata so
 *     partner websites & enterprise CDNs can verify and allowlist trusted agents cleanly).
 *  3. Fail-Closed Bot-Challenge / CAPTCHA Detector: Detects anti-bot challenges (Cloudflare
 *     Turnstile/Interstitial, reCAPTCHA, hCaptcha, HTTP 429 rate-limits) and halts safely
 *     with `HUMAN_HANDOFF_REQUIRED` instead of attempting evasion or risking account bans.
 */

export interface RobotsRuleSet {
  disallowedPaths: string[];
  crawlDelayMs: number;
  fetchedAtMs: number;
}

export interface ChallengeDetectionResult {
  challengeDetected: boolean;
  provider: string | null;
  actionRequired: "NONE" | "HUMAN_HANDOFF_REQUIRED" | "BACKOFF_RETRY";
  reason: string;
}

export function parseRobotsTxt(robotsBody: string, userAgentToken = "nexuslink"): {
  disallowedPaths: string[];
  crawlDelayMs: number;
} {
  const lines = robotsBody.split(/\r?\n/);
  const target = userAgentToken.toLowerCase();

  let activeBlock: "none" | "wildcard" | "specific" = "none";
  const wildcardDisallows: string[] = [];
  const specificDisallows: string[] = [];
  let wildcardDelay = 0;
  let specificDelay = 0;
  let hasSpecificBlock = false;

  for (const rawLine of lines) {
    const clean = rawLine.split("#")[0]?.trim() ?? "";
    if (!clean || !clean.includes(":")) continue;
    const idx = clean.indexOf(":");
    const directive = clean.slice(0, idx).trim().toLowerCase();
    const value = clean.slice(idx + 1).trim();

    if (directive === "user-agent") {
      const ua = value.toLowerCase();
      if (ua === target || target.includes(ua) && ua !== "*") {
        activeBlock = "specific";
        hasSpecificBlock = true;
      } else if (ua === "*") {
        activeBlock = "wildcard";
      } else {
        activeBlock = "none";
      }
      continue;
    }

    if (directive === "disallow" && value) {
      if (activeBlock === "specific") specificDisallows.push(value);
      else if (activeBlock === "wildcard") wildcardDisallows.push(value);
    } else if (directive === "crawl-delay") {
      const secs = Number(value);
      if (Number.isFinite(secs) && secs > 0) {
        const ms = Math.min(30_000, Math.round(secs * 1000));
        if (activeBlock === "specific") specificDelay = Math.max(specificDelay, ms);
        else if (activeBlock === "wildcard") wildcardDelay = Math.max(wildcardDelay, ms);
      }
    }
  }

  return {
    disallowedPaths: hasSpecificBlock ? specificDisallows : wildcardDisallows,
    crawlDelayMs: hasSpecificBlock ? specificDelay : wildcardDelay,
  };
}

export function isPathDisallowedByRobots(pathname: string, disallowedPaths: string[]): string | null {
  for (const rule of disallowedPaths) {
    if (rule === "/") return "/";
    if (pathname.startsWith(rule)) return rule;
  }
  return null;
}

/**
 * Generates transparent, cryptographically verifiable agent identity headers (Web-Bot-Auth style)
 * so enterprise partner domains can verify agent DID identity and allowlist legitimate traffic.
 */
export function buildVerifiedAgentHeaders(params: {
  signer: NexusLinkSigner;
  agentDid: string;
  targetUrl: string;
  nowEpoch?: number;
}): Record<string, string> {
  const ts = String(params.nowEpoch ?? Math.floor(Date.now() / 1000));
  const payload = `nexus-bot-auth-v1|${params.agentDid}|${params.targetUrl}|${ts}`;
  const sig = crypto.sign(null, Buffer.from(payload, "utf8"), params.signer.privateKey).toString("base64url");
  return {
    "X-Nexus-Agent-DID": params.agentDid,
    "X-Nexus-Bot-KeyId": params.signer.keyId,
    "X-Nexus-Bot-Timestamp": ts,
    "X-Nexus-Bot-Signature": sig,
  };
}

/**
 * Detects CAPTCHA / anti-bot interstitials or explicit rate-limit responses so the agent
 * halts cleanly (`HUMAN_HANDOFF_REQUIRED` or `BACKOFF_RETRY`) rather than attempting evasion.
 */
export function detectAccessChallenge(params: {
  httpStatus: number;
  headers?: Record<string, string>;
  bodyText: string;
}): ChallengeDetectionResult {
  const loweredHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    loweredHeaders[k.toLowerCase()] = v.toLowerCase();
  }
  const sample = params.bodyText.slice(0, 6000).toLowerCase();

  if (loweredHeaders["cf-mitigated"]?.includes("challenge") || /just a moment\.\.\.|cf-turnstile|challenges\.cloudflare\.com/i.test(sample)) {
    return {
      challengeDetected: true,
      provider: "Cloudflare Challenge / Turnstile",
      actionRequired: "HUMAN_HANDOFF_REQUIRED",
      reason: "Target origin presented a Cloudflare human verification challenge; halting fail-closed for human handoff or partner API allowlisting.",
    };
  }

  if (/g-recaptcha|www\.google\.com\/recaptcha|hcaptcha\.com\/1\/api\.js|verify you are human/i.test(sample)) {
    return {
      challengeDetected: true,
      provider: "CAPTCHA Verification Gate",
      actionRequired: "HUMAN_HANDOFF_REQUIRED",
      reason: "Target page requires CAPTCHA human verification; halting fail-closed to respect site controls and prevent account bans.",
    };
  }

  if (params.httpStatus === 429) {
    return {
      challengeDetected: true,
      provider: "Origin Rate Limiter (HTTP 429)",
      actionRequired: "BACKOFF_RETRY",
      reason: "Target origin returned HTTP 429 Too Many Requests; pausing requests to comply with site rate limits.",
    };
  }

  return {
    challengeDetected: false,
    provider: null,
    actionRequired: "NONE",
    reason: "No anti-bot challenge detected.",
  };
}

export class RobotsComplianceCache {
  private readonly cache = new Map<string, RobotsRuleSet>();
  private readonly lastHitPerOrigin = new Map<string, number>();

  async checkUrlAllowed(
    targetUrl: string,
    options?: { respectRobots?: boolean; ttlMs?: number; fetcher?: typeof fetch }
  ): Promise<{ allowed: boolean; matchedRule: string | null; recommendedDelayMs: number }> {
    if (options?.respectRobots === false) {
      return { allowed: true, matchedRule: null, recommendedDelayMs: 0 };
    }
    const parsed = new URL(targetUrl);
    const origin = parsed.origin;
    const now = Date.now();
    const ttlMs = options?.ttlMs ?? 600_000;

    let rules = this.cache.get(origin);
    if (!rules || now - rules.fetchedAtMs > ttlMs) {
      const fetchFn = options?.fetcher ?? fetch;
      try {
        const res = await fetchFn(`${origin}/robots.txt`, {
          method: "GET",
          headers: { "User-Agent": "NexusLink-Headless/1.0" },
          signal: AbortSignal.timeout(3000),
        });
        if (res.ok) {
          const text = await res.text();
          const parsedRules = parseRobotsTxt(text, "nexuslink");
          rules = { ...parsedRules, fetchedAtMs: now };
        } else {
          rules = { disallowedPaths: [], crawlDelayMs: 0, fetchedAtMs: now };
        }
      } catch {
        rules = { disallowedPaths: [], crawlDelayMs: 0, fetchedAtMs: now };
      }
      this.cache.set(origin, rules);
    }

    const matchedRule = isPathDisallowedByRobots(parsed.pathname, rules.disallowedPaths);
    if (matchedRule) {
      return { allowed: false, matchedRule, recommendedDelayMs: 0 };
    }

    let recommendedDelayMs = 0;
    if (rules.crawlDelayMs > 0) {
      const prevHit = this.lastHitPerOrigin.get(origin) ?? 0;
      const elapsed = now - prevHit;
      if (prevHit > 0 && elapsed < rules.crawlDelayMs) {
        recommendedDelayMs = rules.crawlDelayMs - elapsed;
      }
    }
    this.lastHitPerOrigin.set(origin, now);
    return { allowed: true, matchedRule: null, recommendedDelayMs };
  }
}
