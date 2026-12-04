import dns from "node:dns/promises";
import net from "node:net";
import type { SessionPolicy } from "./types";

export interface UrlValidationResult {
  allowed: boolean;
  rule: string;
  reason: string;
  normalizedUrl?: string;
  hostname?: string;
}

const CLOUD_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
]);

function isPrivateOrReservedIpv4(ip: string): { restricted: boolean; rule: string; reason: string } {
  const parts = ip.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return { restricted: true, rule: "SSRF_MALFORMED_IP", reason: `Malformed IPv4 literal: ${ip}` };
  }
  const [a, b] = parts as [number, number, number, number];
  if (ip === "169.254.169.254" || ip === "169.254.170.2" || ip === "100.100.100.200") {
    return { restricted: true, rule: "SSRF_CLOUD_METADATA", reason: `Blocked cloud metadata IP ${ip}` };
  }
  if (a === 127) return { restricted: true, rule: "SSRF_LOOPBACK", reason: `Blocked loopback IPv4 ${ip}` };
  if (a === 10) return { restricted: true, rule: "SSRF_RFC1918", reason: `Blocked RFC1918 10.0.0.0/8 IP ${ip}` };
  if (a === 172 && b >= 16 && b <= 31) {
    return { restricted: true, rule: "SSRF_RFC1918", reason: `Blocked RFC1918 172.16.0.0/12 IP ${ip}` };
  }
  if (a === 192 && b === 168) {
    return { restricted: true, rule: "SSRF_RFC1918", reason: `Blocked RFC1918 192.168.0.0/16 IP ${ip}` };
  }
  if (a === 169 && b === 254) {
    return { restricted: true, rule: "SSRF_LINK_LOCAL", reason: `Blocked link-local 169.254.0.0/16 IP ${ip}` };
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return { restricted: true, rule: "SSRF_CGNAT", reason: `Blocked CGNAT 100.64.0.0/10 IP ${ip}` };
  }
  if (a === 0 || a >= 224) {
    return { restricted: true, rule: "SSRF_RESERVED_RANGE", reason: `Blocked reserved/multicast IP ${ip}` };
  }
  return { restricted: false, rule: "OK", reason: "Public IPv4" };
}

function isPrivateOrReservedIp(ipRaw: string): { restricted: boolean; rule: string; reason: string } {
  const ip = ipRaw.replace(/^\[|\]$/g, "").toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (family === 6) {
    if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") {
      return { restricted: true, rule: "SSRF_LOOPBACK", reason: "Blocked IPv6 loopback ::1" };
    }
    if (ip === "::" || ip === "0:0:0:0:0:0:0:0") {
      return { restricted: true, rule: "SSRF_RESERVED_RANGE", reason: "Blocked unspecified IPv6 ::" };
    }
    if (ip.startsWith("::ffff:")) {
      const mapped = ip.slice(7);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      // Hex IPv4-mapped IPv6 form e.g. ::ffff:7f00:1 or ::ffff:a9fe:a9fe
      const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexMatch && hexMatch[1] && hexMatch[2]) {
        const hi = parseInt(hexMatch[1], 16);
        const lo = parseInt(hexMatch[2], 16);
        const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIpv4(dotted);
      }
    }
    if (ip.startsWith("fc") || ip.startsWith("fd")) {
      return { restricted: true, rule: "SSRF_ULA_IPV6", reason: `Blocked unique-local IPv6 ${ip}` };
    }
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) {
      return { restricted: true, rule: "SSRF_LINK_LOCAL_IPV6", reason: `Blocked link-local IPv6 ${ip}` };
    }
    return { restricted: false, rule: "OK", reason: "Public IPv6" };
  }
  return { restricted: false, rule: "NOT_IP", reason: "Hostname" };
}

function matchesDomainPattern(hostname: string, pattern: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  const p = pattern.toLowerCase().trim().replace(/\.$/, "");
  if (!p) return false;
  if (p.startsWith("*.")) {
    const suffix = p.slice(2);
    return h === suffix || h.endsWith(`.${suffix}`);
  }
  return h === p || h.endsWith(`.${p}`);
}

export async function validateEgressUrl(
  rawUrl: string,
  policy: SessionPolicy,
  options?: { resolveDns?: boolean }
): Promise<UrlValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, rule: "INVALID_URL", reason: `Malformed URL: ${rawUrl}` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      allowed: false,
      rule: "BLOCKED_SCHEME",
      reason: `Disallowed URL protocol '${parsed.protocol}'. Only http: and https: are permitted.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      allowed: false,
      rule: "EMBEDDED_CREDENTIALS_BLOCKED",
      reason: "URLs containing embedded userinfo credentials are blocked.",
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    return { allowed: false, rule: "MISSING_HOSTNAME", reason: "URL has no hostname." };
  }

  if (CLOUD_METADATA_HOSTS.has(hostname)) {
    return {
      allowed: false,
      rule: "SSRF_CLOUD_METADATA",
      reason: `Blocked cloud instance metadata endpoint '${hostname}'.`,
    };
  }

  // Domain denylist always wins
  for (const denied of policy.blockedDomains) {
    if (matchesDomainPattern(hostname, denied)) {
      return {
        allowed: false,
        rule: "DOMAIN_DENYLIST",
        reason: `Domain '${hostname}' matches session/global denylist rule '${denied}'.`,
      };
    }
  }

  // Domain allowlist if non-empty
  if (policy.allowedDomains.length > 0) {
    const permitted = policy.allowedDomains.some((allowed) => matchesDomainPattern(hostname, allowed));
    if (!permitted) {
      return {
        allowed: false,
        rule: "DOMAIN_ALLOWLIST_MISS",
        reason: `Domain '${hostname}' is outside session allowlist [${policy.allowedDomains.join(", ")}].`,
      };
    }
  }

  const isLocalhostHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost");

  if (isLocalhostHost) {
    if (!policy.allowLocalhost) {
      return {
        allowed: false,
        rule: "SSRF_LOOPBACK",
        reason: `Loopback host '${hostname}' is blocked by SSRF firewall (allowLocalhost=false).`,
      };
    }
    return { allowed: true, rule: "ALLOWLISTED_LOCALHOST", reason: "Explicitly allowlisted localhost", normalizedUrl: parsed.toString(), hostname };
  }

  // Numeric/obfuscated IP literal check
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
    return {
      allowed: false,
      rule: "SSRF_OBFUSCATED_IP",
      reason: `Obfuscated numeric hostname '${hostname}' blocked by SSRF firewall.`,
    };
  }

  const literalCheck = isPrivateOrReservedIp(hostname);
  if (literalCheck.restricted) {
    return { allowed: false, rule: literalCheck.rule, reason: literalCheck.reason };
  }

  // Optional DNS resolution check to defeat DNS rebinding to internal IPs
  if ((options?.resolveDns ?? true) && net.isIP(hostname) === 0) {
    try {
      const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
      for (const addr of addresses) {
        const dnsCheck = isPrivateOrReservedIp(addr.address);
        if (dnsCheck.restricted) {
          return {
            allowed: false,
            rule: `${dnsCheck.rule}_DNS`,
            reason: `Hostname '${hostname}' resolved to restricted IP ${addr.address} (${dnsCheck.reason}).`,
          };
        }
      }
    } catch {
      // Unresolvable hosts fail later on fetch; do not mask network errors as policy allow
    }
  }

  return {
    allowed: true,
    rule: "ALLOWED",
    reason: "Passed SSRF and domain policy validation.",
    normalizedUrl: parsed.toString(),
    hostname,
  };
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  consume(key: string, maxPerMinute: number, nowMs = Date.now()): { allowed: boolean; remaining: number } {
    const windowStart = nowMs - 60_000;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= maxPerMinute) {
      this.hits.set(key, recent);
      return { allowed: false, remaining: 0 };
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    return { allowed: true, remaining: Math.max(0, maxPerMinute - recent.length) };
  }
}

export interface TrustChainVerifyResult {
  valid: boolean;
  authorized: boolean;
  did: string;
  status: string | null;
  reputationScore: number | null;
  trustTier: string | null;
  reasons: string[];
}

export interface NexusTrustChainBridge {
  verifyDID(params: {
    did: string;
    minReputationScore?: number;
    requiredCapability?: string;
  }): Promise<TrustChainVerifyResult>;
  reportViolation?(params: {
    did: string;
    referenceId: string;
    reason: string;
  }): Promise<void>;
}

export function createHttpTrustChainBridge(options?: {
  trustChainUrl?: string;
  trustChainToken?: string;
  timeoutMs?: number;
}): NexusTrustChainBridge | null {
  const url = (options?.trustChainUrl ?? process.env.TRUSTCHAIN_URL)?.trim().replace(/\/+$/, "");
  if (!url) return null;
  const token = (options?.trustChainToken ?? process.env.TRUSTCHAIN_API_TOKEN)?.trim();
  const timeoutMs = options?.timeoutMs ?? Number(process.env.NEXUS_LINK_BRIDGE_TIMEOUT_MS ?? 4000);

  return {
    verifyDID: async ({ did, minReputationScore, requiredCapability }) => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${url}/api/v1/did/verify`, {
        method: "POST",
        headers,
        body: JSON.stringify({ did, minReputationScore, requiredCapability }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`TrustChain verifyDID failed (HTTP ${res.status})`);
      }
      return (await res.json()) as TrustChainVerifyResult;
    },
    reportViolation: async ({ did, referenceId, reason }) => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      await fetch(`${url}/api/v1/reputation/update`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          did,
          source: "AEGISGATE",
          eventType: "AEGIS_POLICY_VIOLATION",
          referenceId,
          idempotencyKey: `nexus-link-sec-${referenceId}`,
          reason,
          operator: "Nexus Link SSRF Firewall",
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }).catch(() => undefined);
    },
  };
}
