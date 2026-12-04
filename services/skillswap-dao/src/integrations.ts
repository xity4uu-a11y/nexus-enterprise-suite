export interface VerifiedDidSummary {
  valid: boolean;
  authorized: boolean;
  did: string;
  status: string | null;
  reputationScore: number | null;
  trustTier: string | null;
  reasons: string[];
}

export interface TrustChainOracleBridge {
  verifyDID(params: {
    did: string;
    minReputationScore?: number;
    requiredCapability?: string;
  }): Promise<VerifiedDidSummary>;
  reportReputation(params: {
    did: string;
    eventType: "A2A_SETTLEMENT_SUCCESS" | "A2A_DISPUTE_LOST" | "A2A_SLA_EXPIRED";
    settlementVolumeMicroUsd?: number;
    referenceId?: string;
    idempotencyKey?: string;
    reason: string;
  }): Promise<void>;
}

export interface A2AClearEscrowBridge {
  createEscrow(params: {
    buyerAgentId: string;
    sellerAgentId: string;
    serviceType: string;
    taskSummary: string;
    taskSpec: Record<string, unknown>;
    escrowAmountMicroUsd: number;
    maxPriceMicroUsd: number;
    slaDeadlineEpoch: number;
    minQualityScore: number;
    idempotencyKey?: string | null;
  }): Promise<{ escrowId: string; status: string }>;
}

export interface AegisGateGuardBridge {
  evaluateSqlGuard(params: {
    agentId: string;
    sql: string;
    apiKey?: string;
  }): Promise<{ allowed: boolean; decision: string; commitHash: string; reasons: string[] }>;
}

export interface EcosystemBridges {
  trustChain: TrustChainOracleBridge | null;
  a2aClear: A2AClearEscrowBridge | null;
  aegisGate: AegisGateGuardBridge | null;
}

export function createHttpEcosystemBridges(options?: {
  trustChainUrl?: string;
  trustChainToken?: string;
  a2aClearUrl?: string;
  a2aApiKey?: string;
  aegisGateUrl?: string;
  timeoutMs?: number;
}): EcosystemBridges {
  const timeoutMs = options?.timeoutMs ?? Number(process.env.SKILLSWAP_BRIDGE_TIMEOUT_MS ?? 4000);
  const tcUrl = (options?.trustChainUrl ?? process.env.TRUSTCHAIN_URL)?.trim().replace(/\/+$/, "");
  const tcToken = (options?.trustChainToken ?? process.env.TRUSTCHAIN_API_TOKEN)?.trim();
  const a2aUrl = (options?.a2aClearUrl ?? process.env.A2A_CLEAR_GATEWAY_URL)?.trim().replace(/\/+$/, "");
  const a2aKey = (options?.a2aApiKey ?? process.env.A2A_API_KEY)?.trim();
  const aegisUrl = (options?.aegisGateUrl ?? process.env.AEGISGATE_URL)?.trim().replace(/\/+$/, "");

  const trustChain: TrustChainOracleBridge | null = tcUrl
    ? {
        verifyDID: async ({ did, minReputationScore, requiredCapability }) => {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (tcToken) headers.Authorization = `Bearer ${tcToken}`;
          const res = await fetch(`${tcUrl}/api/v1/did/verify`, {
            method: "POST",
            headers,
            body: JSON.stringify({ did, minReputationScore, requiredCapability }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) {
            throw new Error(`TrustChain verifyDID failed (HTTP ${res.status})`);
          }
          return (await res.json()) as VerifiedDidSummary;
        },
        reportReputation: async (input) => {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (tcToken) headers.Authorization = `Bearer ${tcToken}`;
          const res = await fetch(`${tcUrl}/api/v1/reputation/update`, {
            method: "POST",
            headers,
            body: JSON.stringify({
              did: input.did,
              source: "A2A_CLEAR",
              eventType: input.eventType,
              settlementVolumeMicroUsd: input.settlementVolumeMicroUsd ?? 0,
              referenceId: input.referenceId ?? null,
              idempotencyKey: input.idempotencyKey ?? null,
              reason: input.reason,
              operator: "SkillSwap DAO Marketplace",
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok && res.status !== 404) {
            throw new Error(`TrustChain reputation update failed (HTTP ${res.status})`);
          }
        },
      }
    : null;

  const a2aClear: A2AClearEscrowBridge | null = a2aUrl
    ? {
        createEscrow: async (params) => {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (a2aKey) headers.Authorization = `Bearer ${a2aKey}`;
          const res = await fetch(`${a2aUrl}/api/escrows`, {
            method: "POST",
            headers,
            body: JSON.stringify({
              ...params,
              autoSignSandbox: process.env.NODE_ENV !== "production",
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          const body = (await res.json().catch(() => ({}))) as {
            id?: string;
            status?: string;
            escrow?: { id?: string; status?: string };
            error?: string;
          };
          if (!res.ok) {
            throw new Error(body.error || `A2A Clear createEscrow failed (HTTP ${res.status})`);
          }
          const escrowId = body.id ?? body.escrow?.id;
          if (!escrowId) {
            throw new Error("A2A Clear response missing escrow id");
          }
          return { escrowId, status: body.status ?? body.escrow?.status ?? "FUNDED" };
        },
      }
    : null;

  const aegisGate: AegisGateGuardBridge | null = aegisUrl
    ? {
        evaluateSqlGuard: async ({ agentId, sql, apiKey }) => {
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (apiKey) headers["x-aegis-api-key"] = apiKey;
          const res = await fetch(`${aegisUrl}/api/intercept/sql`, {
            method: "POST",
            headers,
            body: JSON.stringify({ agentId, sql, apiKey }),
            signal: AbortSignal.timeout(timeoutMs),
          });
          const body = (await res.json().catch(() => ({}))) as {
            allowed?: boolean;
            decision?: string;
            commitHash?: string;
            reasons?: string[];
            error?: string;
          };
          if (!res.ok && body.allowed === undefined) {
            throw new Error(body.error || `AegisGate guard check failed (HTTP ${res.status})`);
          }
          return {
            allowed: Boolean(body.allowed),
            decision: body.decision ?? (body.allowed ? "ALLOWED" : "BLOCKED"),
            commitHash: body.commitHash ?? "ag_guard_denied",
            reasons: body.reasons ?? [body.error ?? "AegisGate policy rejected action"],
          };
        },
      }
    : null;

  return { trustChain, a2aClear, aegisGate };
}
