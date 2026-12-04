export type AccessLayer = "PUBLIC_OPEN_CORE" | "ENTERPRISE_LICENSED" | "DECENTRALIZED_A2A";

export interface EnterpriseJwtClaims {
  sub: string;
  org: string;
  role: "admin" | "auditor" | "operator";
  kycVerified: boolean;
  iat: number;
  exp: number;
}

export interface EnterpriseLicenseClaims {
  licenseId: string;
  organization: string;
  edition: "COMMUNITY" | "ENTERPRISE";
  maxAgents: number;
  annualContractUsd: number;
  features: string[];
  issuedAt: string;
  expiresAt: string;
}

export interface Groth16ProofEnvelope {
  proof: {
    pi_a: string[];
    pi_b: string[][];
    pi_c: string[];
  };
  publicSignals: string[];
}

export interface RoutePolicy {
  prefix: string;
  layer: AccessLayer;
  upstreamBaseUrl: string;
  stripPrefix: boolean;
  requiredEnterpriseFeature?: string;
  requireZkProof?: boolean;
  rateLimitPerMinute?: number;
}

export interface GatewayTelemetry {
  totalRequests: number;
  byLayer: Record<AccessLayer, { allowed: number; blocked: number }>;
  blocksByCode: Record<string, number>;
  recentDecisions: Array<{
    timestamp: string;
    layer: AccessLayer;
    method: string;
    path: string;
    decision: "ALLOWED" | "BLOCKED";
    statusCode: number;
    code: string;
    actor: string;
  }>;
}
