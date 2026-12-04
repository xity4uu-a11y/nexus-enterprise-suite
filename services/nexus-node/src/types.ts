export interface NodeGeoLocation {
  region: string;
  country: string;
  city: string;
  lat: number;
  lon: number;
}

export interface NodeRegistrationPayload {
  nodeDid: string;
  publicKeyHex: string;
  endpointUrl: string;
  geo: NodeGeoLocation;
  capabilities: string[];
  collateralBondAddress: string;
  collateralBondMicroUsd: number;
  popaProofHash: string;
  maxConcurrency: number;
  registeredAtEpoch: number;
  signatureHex: string;
}

export interface NodeHeartbeatPayload {
  nodeDid: string;
  timestampEpoch: number;
  activeLoad: number;
  maxConcurrency: number;
  uptimeSeconds: number;
  avgLatencyMs: number;
  signatureHex: string;
}

export interface BrowseExecutionRequest {
  requestId: string;
  url: string;
  clientAgentDid?: string;
  requireZkTls?: boolean;
  allowLocalhost?: boolean;
}

export interface ZkTlsAttestationProof {
  protocol: "groth16-zktls-v1";
  curve: "bn128";
  targetOrigin: string;
  tlsCipherSuite: string;
  tlsTranscriptSha256: string;
  domSha256: string;
  transcriptFieldCommitment: string;
  proof: {
    pi_a: [string, string, string];
    pi_b: [[string, string], [string, string], [string, string]];
    pi_c: [string, string, string];
  };
  publicSignals: [string, string, string, string, string];
  notaryDid: string;
  notaryPublicKeyHex: string;
  notarySignatureHex: string;
  attestedAtEpoch: number;
}

export interface NodeExecutionReceipt {
  receiptId: string;
  requestId: string;
  nodeDid: string;
  nodePublicKeyHex: string;
  url: string;
  finalUrl: string;
  httpStatus: number;
  domSha256: string;
  extractedSha256: string;
  latencyMs: number;
  executedAt: string;
  signatureHex: string;
}

export interface BrowseExecutionResponse {
  requestId: string;
  nodeDid: string;
  geo: NodeGeoLocation;
  page: {
    url: string;
    finalUrl: string;
    httpStatus: number;
    title: string;
    headings: string[];
    textExcerpt: string;
    domSha256: string;
    metaDescription?: string;
    paragraphs?: string[];
    links?: Array<{ text: string; href: string }>;
    images?: Array<{ alt: string; src: string }>;
    responseHeaders?: Record<string, string>;
    contentType?: string;
    wordCount?: number;
    readingTimeMin?: number;
    byteSize?: number;
    htmlPreview?: string;
  };
  receipt: NodeExecutionReceipt;
  zkTlsProof: ZkTlsAttestationProof;
}
