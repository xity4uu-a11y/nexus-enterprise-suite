export type BrowserDriverKind = "http-dom" | "cdp-playwright";

export type SessionStatus = "ACTIVE" | "CLOSED" | "TERMINATED_POLICY";

export type BrowserActionType = "NAVIGATE" | "CLICK" | "FILL" | "EXTRACT" | "SNAPSHOT";

export interface AccessibilityNode {
  ref: string;
  role: "link" | "button" | "textbox" | "select" | "heading" | "form" | "table" | "landmark";
  tag: string;
  name: string;
  href?: string;
  inputName?: string;
  inputType?: string;
  formIndex?: number;
  value?: string;
}

export interface ExtractedTable {
  headers: string[];
  rows: string[][];
}

export interface PageSnapshot {
  url: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  title: string;
  description: string;
  textExcerpt: string;
  headings: string[];
  links: Array<{ ref: string; text: string; href: string }>;
  tables: ExtractedTable[];
  structuredJsonLd: unknown[];
  accessibilityTree: AccessibilityNode[];
  domSha256: string;
  byteLength: number;
  latencyMs: number;
  capturedAt: string;
}

export interface SessionPolicy {
  allowedDomains: string[];
  blockedDomains: string[];
  maxActionsPerMinute: number;
  maxResponseBytes: number;
  allowLocalhost: boolean;
}

export interface BrowserSessionRecord {
  sessionId: string;
  agentDid: string;
  agentName: string;
  taskLabel: string;
  driver: BrowserDriverKind;
  status: SessionStatus;
  policy: SessionPolicy;
  currentUrl: string | null;
  currentTitle: string | null;
  lastSnapshot: PageSnapshot | null;
  actionCount: number;
  blockedCount: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface PageExecutionReceipt {
  receiptId: string;
  sessionId: string;
  agentDid: string;
  actionType: BrowserActionType;
  targetRef: string | null;
  url: string;
  finalUrl: string;
  httpStatus: number;
  domSha256: string;
  extractedDataSha256: string;
  accessibilityNodeCount: number;
  issuedAt: string;
  signerKeyId: string;
  signerPublicKeyHex: string;
  signatureHex: string;
}

export interface SecurityBlockEvent {
  blockId: string;
  sessionId: string | null;
  agentDid: string;
  attemptedUrl: string;
  rule: string;
  reason: string;
  blockedAt: string;
}

export interface BrowserAuditEntry {
  seq: number;
  entryId: string;
  eventType:
    | "SESSION_CREATED"
    | "SESSION_CLOSED"
    | "PAGE_NAVIGATED"
    | "PAGE_ACTION"
    | "SECURITY_BLOCKED"
    | "KYC_REJECTED";
  sessionId: string | null;
  agentDid: string;
  payloadJson: string;
  previousHash: string;
  entryHash: string;
  signerKeyId: string;
  signatureHex: string;
  createdAt: string;
}

export interface AuditChainVerification {
  valid: boolean;
  checkedEntries: number;
  headHash: string;
  errors: string[];
}

export interface CreateSessionInput {
  agentDid: string;
  agentName?: string;
  taskLabel?: string;
  driver?: BrowserDriverKind;
  allowedDomains?: string[];
  blockedDomains?: string[];
  maxActionsPerMinute?: number;
  allowLocalhost?: boolean;
  minReputationScore?: number;
}

export interface NavigateInput {
  url: string;
  headers?: Record<string, string>;
}

export interface ActInput {
  type: "click" | "fill" | "extract" | "snapshot";
  ref?: string;
  value?: string;
  selector?: string;
}

export interface ActionExecutionResult {
  session: BrowserSessionRecord;
  snapshot: PageSnapshot;
  receipt: PageExecutionReceipt;
  extracted?: Record<string, unknown>;
}

export interface NexusLinkOverview {
  totalSessions: number;
  activeSessions: number;
  totalActions: number;
  totalReceipts: number;
  totalSecurityBlocks: number;
  driverDefault: BrowserDriverKind;
  auditChainValid: boolean;
  auditEntries: number;
  signerKeyId: string;
  signerPublicKeyHex: string;
  recentSessions: BrowserSessionRecord[];
  recentReceipts: PageExecutionReceipt[];
  recentBlocks: SecurityBlockEvent[];
}
