import crypto from "node:crypto";
import {
  buildVerifiedAgentHeaders,
  detectAccessChallenge,
  RobotsComplianceCache,
} from "./compliance-web";
import {
  canonicalJson,
  computeAuditEntryHash,
  GENESIS_HASH,
  loadNexusLinkSigner,
  sha256Hex,
  signExecutionReceipt,
  verifyAuditSignature,
  verifyExecutionReceiptSignature,
  type NexusLinkSigner,
} from "./crypto";
import { BuiltInHttpDomDriver, CdpPlaywrightDriver, extractDomSnapshot, type BrowserDriver } from "./dom-engine";
import {
  createHttpTrustChainBridge,
  SlidingWindowRateLimiter,
  validateEgressUrl,
  type NexusTrustChainBridge,
} from "./security";
import {
  ConcurrentSessionPool,
  ResourcePoolError,
  type ResourcePoolConfig,
  type ResourcePoolStats,
} from "./session-pool";
import { createNexusLinkStore, type NexusLinkStore } from "./storage";
import type {
  ActInput,
  ActionExecutionResult,
  AuditChainVerification,
  BrowserDriverKind,
  BrowserSessionRecord,
  CreateSessionInput,
  NavigateInput,
  NexusLinkOverview,
  PageExecutionReceipt,
  SecurityBlockEvent,
  SessionPolicy,
} from "./types";

export class NexusLinkError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface NexusLinkEngineOptions {
  store?: NexusLinkStore;
  signerSeedHex?: string;
  trustChainBridge?: NexusTrustChainBridge | null;
  defaultDriver?: BrowserDriverKind;
  defaultMinReputationScore?: number;
  globalBlockedDomains?: string[];
  allowLocalhostByDefault?: boolean;
  respectRobotsTxt?: boolean;
  poolConfig?: Partial<ResourcePoolConfig>;
}

export class NexusLinkEngine {
  readonly store: NexusLinkStore;
  readonly signer: NexusLinkSigner;
  readonly defaultDriver: BrowserDriverKind;
  readonly defaultMinReputationScore: number;
  readonly globalBlockedDomains: string[];
  readonly allowLocalhostByDefault: boolean;
  readonly respectRobotsTxt: boolean;
  readonly pool: ConcurrentSessionPool;
  readonly robotsCache = new RobotsComplianceCache();
  private readonly trustChainBridge: NexusTrustChainBridge | null;
  private readonly rateLimiter = new SlidingWindowRateLimiter();
  private readonly drivers: Record<BrowserDriverKind, BrowserDriver>;

  constructor(options?: NexusLinkEngineOptions) {
    this.store = options?.store ?? createNexusLinkStore();
    this.signer = loadNexusLinkSigner(options?.signerSeedHex);
    this.defaultDriver =
      options?.defaultDriver ??
      ((process.env.NEXUS_LINK_DEFAULT_DRIVER?.trim().toLowerCase() === "cdp-playwright"
        ? "cdp-playwright"
        : "http-dom") as BrowserDriverKind);
    this.defaultMinReputationScore =
      options?.defaultMinReputationScore ?? Number(process.env.NEXUS_LINK_MIN_REPUTATION ?? 500);
    this.globalBlockedDomains =
      options?.globalBlockedDomains ??
      (process.env.NEXUS_LINK_BLOCKED_DOMAINS ?? "internal.corp,metadata.google.internal")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    this.allowLocalhostByDefault =
      options?.allowLocalhostByDefault ??
      (process.env.NEXUS_LINK_ALLOW_LOCALHOST?.trim().toLowerCase() === "true");
    this.respectRobotsTxt =
      options?.respectRobotsTxt ??
      (process.env.NEXUS_RESPECT_ROBOTS?.trim().toLowerCase() !== "false");
    this.pool = new ConcurrentSessionPool(options?.poolConfig);
    this.trustChainBridge =
      options?.trustChainBridge !== undefined ? options.trustChainBridge : createHttpTrustChainBridge();
    this.drivers = {
      "http-dom": new BuiltInHttpDomDriver(),
      "cdp-playwright": new CdpPlaywrightDriver(),
    };
  }

  async initialize(): Promise<void> {
    await this.store.init();
  }

  async close(): Promise<void> {
    await this.store.close();
  }

  getPoolStats(): ResourcePoolStats {
    return this.pool.getStats();
  }

  async reapIdleSessions(nowMs?: number): Promise<string[]> {
    return this.pool.reapIdleSessions(async (sessionId) => {
      const existing = await this.store.getSession(sessionId);
      if (existing && existing.status === "ACTIVE") {
        await this.closeSession(sessionId);
      }
    }, nowMs);
  }

  private async verifyAgentKyc(agentDid: string, minReputationScore?: number): Promise<void> {
    if (!this.trustChainBridge) return;
    const minScore = minReputationScore ?? this.defaultMinReputationScore;
    let verification;
    try {
      verification = await this.trustChainBridge.verifyDID({
        did: agentDid,
        minReputationScore: minScore,
      });
    } catch (err) {
      throw new NexusLinkError(
        "TRUSTCHAIN_UNAVAILABLE",
        `TrustChain KYC oracle failed closed: ${err instanceof Error ? err.message : String(err)}`,
        503
      );
    }

    if (!verification.valid || !verification.authorized) {
      await this.store.appendAuditEntry({
        entryId: `aud_${crypto.randomBytes(6).toString("hex")}`,
        eventType: "KYC_REJECTED",
        sessionId: null,
        agentDid,
        payload: {
          status: verification.status,
          reputationScore: verification.reputationScore,
          reasons: verification.reasons,
        },
        signer: this.signer,
      });
      throw new NexusLinkError(
        "TRUSTCHAIN_KYC_REJECTED",
        `Agent ${agentDid} rejected by TrustChain ID (status=${verification.status ?? "UNKNOWN"}, score=${verification.reputationScore ?? "N/A"}): ${verification.reasons.join("; ")}`,
        403
      );
    }
  }

  async createSession(input: CreateSessionInput): Promise<BrowserSessionRecord> {
    const agentDid = input.agentDid?.trim();
    if (!agentDid) {
      throw new NexusLinkError("INVALID_AGENT_DID", "agentDid is required to launch a browser session.", 400);
    }

    await this.verifyAgentKyc(agentDid, input.minReputationScore);

    const now = new Date().toISOString();
    const policy: SessionPolicy = {
      allowedDomains: (input.allowedDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean),
      blockedDomains: [
        ...new Set([
          ...this.globalBlockedDomains,
          ...(input.blockedDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean),
        ]),
      ],
      maxActionsPerMinute: Math.max(1, Math.min(240, Number(input.maxActionsPerMinute ?? 60))),
      maxResponseBytes: Number(process.env.NEXUS_LINK_MAX_RESPONSE_BYTES ?? 2_000_000),
      allowLocalhost: input.allowLocalhost ?? this.allowLocalhostByDefault,
    };

    const session: BrowserSessionRecord = {
      sessionId: `nxs_${crypto.randomBytes(8).toString("hex")}`,
      agentDid,
      agentName: input.agentName?.trim() || agentDid.slice(0, 32),
      taskLabel: input.taskLabel?.trim() || "Autonomous Web Navigation",
      driver: input.driver ?? this.defaultDriver,
      status: "ACTIVE",
      policy,
      currentUrl: null,
      currentTitle: null,
      lastSnapshot: null,
      actionCount: 0,
      blockedCount: 0,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
    };

    try {
      this.pool.registerSession(session.sessionId, session.agentDid);
    } catch (err) {
      if (err instanceof ResourcePoolError) {
        throw new NexusLinkError(err.code, err.message, err.statusCode);
      }
      throw err;
    }

    await this.store.saveSession(session);
    await this.store.appendAuditEntry({
      entryId: `aud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "SESSION_CREATED",
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      payload: { driver: session.driver, taskLabel: session.taskLabel, policy: session.policy },
      signer: this.signer,
    });

    return session;
  }

  private async recordBlock(session: BrowserSessionRecord, attemptedUrl: string, rule: string, reason: string): Promise<SecurityBlockEvent> {
    const block: SecurityBlockEvent = {
      blockId: `blk_${crypto.randomBytes(6).toString("hex")}`,
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      attemptedUrl,
      rule,
      reason,
      blockedAt: new Date().toISOString(),
    };
    session.blockedCount += 1;
    session.updatedAt = block.blockedAt;
    await this.store.saveSession(session);
    await this.store.saveSecurityBlock(block);
    await this.store.appendAuditEntry({
      entryId: `aud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "SECURITY_BLOCKED",
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      payload: { blockId: block.blockId, attemptedUrl, rule, reason },
      signer: this.signer,
    });

    if (this.trustChainBridge?.reportViolation && rule.startsWith("SSRF_")) {
      await this.trustChainBridge.reportViolation({
        did: session.agentDid,
        referenceId: block.blockId,
        reason: `Nexus Link blocked SSRF egress (${rule}) to ${attemptedUrl}`,
      });
    }

    return block;
  }

  async navigate(sessionId: string, input: NavigateInput): Promise<ActionExecutionResult> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new NexusLinkError("SESSION_NOT_FOUND", `Browser session '${sessionId}' not found.`, 404);
    }
    if (session.status !== "ACTIVE") {
      throw new NexusLinkError("SESSION_INACTIVE", `Browser session '${sessionId}' is ${session.status}.`, 409);
    }

    await this.verifyAgentKyc(session.agentDid);

    const rate = this.rateLimiter.consume(session.sessionId, session.policy.maxActionsPerMinute);
    if (!rate.allowed) {
      await this.recordBlock(
        session,
        input.url,
        "RATE_LIMIT_EXCEEDED",
        `Exceeded ${session.policy.maxActionsPerMinute} browser actions/min.`
      );
      throw new NexusLinkError("RATE_LIMIT_EXCEEDED", "Session rate limit exceeded.", 429);
    }

    const driver = this.drivers[session.driver];
    try {
      // Pre-check SSRF firewall BEFORE touching robots.txt or origin
      const egressCheck = await validateEgressUrl(input.url, session.policy);
      if (!egressCheck.allowed) {
        await this.recordBlock(session, input.url, egressCheck.rule, egressCheck.reason);
        throw new NexusLinkError(egressCheck.rule, egressCheck.reason, 403);
      }

      // Respect site robots.txt policies (lawful & polite web access)
      if (this.respectRobotsTxt) {
        const robots = await this.robotsCache.checkUrlAllowed(input.url, { respectRobots: true });
        if (!robots.allowed) {
          const reason = `URL path disallowed by origin robots.txt rule '${robots.matchedRule}'.`;
          await this.recordBlock(session, input.url, "ROBOTS_DISALLOWED", reason);
          throw new NexusLinkError("ROBOTS_DISALLOWED", reason, 403);
        }
      }

      const verifiedHeaders = {
        ...buildVerifiedAgentHeaders({
          signer: this.signer,
          agentDid: session.agentDid,
          targetUrl: input.url,
        }),
        ...(input.headers ?? {}),
      };

      const snapshot = await this.pool.runBounded(session.sessionId, () =>
        driver.navigate(session.sessionId, input.url, session.policy, verifiedHeaders)
      );

      // Fail-closed CAPTCHA / bot-challenge detection -> escalate to human handoff instead of evasion
      const challenge = detectAccessChallenge({
        httpStatus: snapshot.httpStatus,
        bodyText: `${snapshot.title} ${snapshot.textExcerpt}`,
      });
      if (challenge.challengeDetected) {
        await this.recordBlock(session, snapshot.finalUrl, challenge.actionRequired, challenge.reason);
        throw new NexusLinkError(
          challenge.actionRequired,
          `${challenge.provider}: ${challenge.reason}`,
          challenge.actionRequired === "BACKOFF_RETRY" ? 429 : 428
        );
      }

      const issuedAt = new Date().toISOString();
      const extractedDataSha256 = sha256Hex(
        canonicalJson({
          title: snapshot.title,
          headings: snapshot.headings,
          tables: snapshot.tables,
          structuredJsonLd: snapshot.structuredJsonLd,
        })
      );

      const receipt = signExecutionReceipt(this.signer, {
        receiptId: `rcpt_${crypto.randomBytes(8).toString("hex")}`,
        sessionId: session.sessionId,
        agentDid: session.agentDid,
        actionType: "NAVIGATE",
        targetRef: null,
        url: input.url,
        finalUrl: snapshot.finalUrl,
        httpStatus: snapshot.httpStatus,
        domSha256: snapshot.domSha256,
        extractedDataSha256,
        accessibilityNodeCount: snapshot.accessibilityTree.length,
        issuedAt,
      });

      session.currentUrl = snapshot.finalUrl;
      session.currentTitle = snapshot.title;
      session.lastSnapshot = snapshot;
      session.actionCount += 1;
      session.updatedAt = issuedAt;

      await this.store.saveSession(this.pool.compactSessionForStorage(session));
      await this.store.saveReceipt(receipt);
      await this.store.appendAuditEntry({
        entryId: `aud_${crypto.randomBytes(6).toString("hex")}`,
        eventType: "PAGE_NAVIGATED",
        sessionId: session.sessionId,
        agentDid: session.agentDid,
        payload: {
          receiptId: receipt.receiptId,
          finalUrl: snapshot.finalUrl,
          httpStatus: snapshot.httpStatus,
          domSha256: snapshot.domSha256,
          a11yNodes: snapshot.accessibilityTree.length,
        },
        signer: this.signer,
      });

      return { session, snapshot, receipt };
    } catch (err) {
      if (err instanceof ResourcePoolError) {
        throw new NexusLinkError(err.code, err.message, err.statusCode);
      }
      const secErr = err as Error & { securityRule?: string; attemptedUrl?: string };
      if (secErr.securityRule) {
        await this.recordBlock(session, secErr.attemptedUrl ?? input.url, secErr.securityRule, secErr.message);
        throw new NexusLinkError(secErr.securityRule, secErr.message, 403);
      }
      if (err instanceof NexusLinkError) throw err;
      throw new NexusLinkError(
        "NAVIGATION_FAILED",
        `Navigation to ${input.url} failed: ${err instanceof Error ? err.message : String(err)}`,
        502
      );
    }
  }

  async act(sessionId: string, action: ActInput): Promise<ActionExecutionResult> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new NexusLinkError("SESSION_NOT_FOUND", `Browser session '${sessionId}' not found.`, 404);
    }
    if (session.status !== "ACTIVE") {
      throw new NexusLinkError("SESSION_INACTIVE", `Browser session '${sessionId}' is ${session.status}.`, 409);
    }

    await this.verifyAgentKyc(session.agentDid);

    const rate = this.rateLimiter.consume(session.sessionId, session.policy.maxActionsPerMinute);
    if (!rate.allowed) {
      await this.recordBlock(
        session,
        session.currentUrl ?? "about:blank",
        "RATE_LIMIT_EXCEEDED",
        `Exceeded ${session.policy.maxActionsPerMinute} browser actions/min.`
      );
      throw new NexusLinkError("RATE_LIMIT_EXCEEDED", "Session rate limit exceeded.", 429);
    }

    const driver = this.drivers[session.driver];
    try {
      const { snapshot, extracted } = await this.pool.runBounded(session.sessionId, () =>
        driver.act(session.sessionId, action, session.policy)
      );
      const issuedAt = new Date().toISOString();
      const extractedDataSha256 = sha256Hex(canonicalJson(extracted ?? { title: snapshot.title }));
      const actionType = action.type.toUpperCase() as PageExecutionReceipt["actionType"];

      const receipt = signExecutionReceipt(this.signer, {
        receiptId: `rcpt_${crypto.randomBytes(8).toString("hex")}`,
        sessionId: session.sessionId,
        agentDid: session.agentDid,
        actionType,
        targetRef: action.ref ?? action.selector ?? null,
        url: session.currentUrl ?? snapshot.url,
        finalUrl: snapshot.finalUrl,
        httpStatus: snapshot.httpStatus,
        domSha256: snapshot.domSha256,
        extractedDataSha256,
        accessibilityNodeCount: snapshot.accessibilityTree.length,
        issuedAt,
      });

      session.currentUrl = snapshot.finalUrl;
      session.currentTitle = snapshot.title;
      session.lastSnapshot = snapshot;
      session.actionCount += 1;
      session.updatedAt = issuedAt;

      await this.store.saveSession(this.pool.compactSessionForStorage(session));
      await this.store.saveReceipt(receipt);
      await this.store.appendAuditEntry({
        entryId: `aud_${crypto.randomBytes(6).toString("hex")}`,
        eventType: "PAGE_ACTION",
        sessionId: session.sessionId,
        agentDid: session.agentDid,
        payload: {
          receiptId: receipt.receiptId,
          actionType,
          targetRef: action.ref ?? action.selector ?? null,
          finalUrl: snapshot.finalUrl,
          domSha256: snapshot.domSha256,
        },
        signer: this.signer,
      });

      return { session, snapshot, receipt, extracted };
    } catch (err) {
      if (err instanceof ResourcePoolError) {
        throw new NexusLinkError(err.code, err.message, err.statusCode);
      }
      const secErr = err as Error & { securityRule?: string; attemptedUrl?: string };
      if (secErr.securityRule) {
        await this.recordBlock(
          session,
          secErr.attemptedUrl ?? session.currentUrl ?? "about:blank",
          secErr.securityRule,
          secErr.message
        );
        throw new NexusLinkError(secErr.securityRule, secErr.message, 403);
      }
      if (err instanceof NexusLinkError) throw err;
      throw new NexusLinkError("ACTION_FAILED", err instanceof Error ? err.message : String(err), 400);
    }
  }

  async closeSession(sessionId: string): Promise<BrowserSessionRecord> {
    const session = await this.store.getSession(sessionId);
    if (!session) {
      throw new NexusLinkError("SESSION_NOT_FOUND", `Browser session '${sessionId}' not found.`, 404);
    }
    const now = new Date().toISOString();
    session.status = "CLOSED";
    session.closedAt = now;
    session.updatedAt = now;
    this.drivers[session.driver].disposeSession(session.sessionId);
    this.pool.releaseSession(session.sessionId);
    await this.store.saveSession(session);
    await this.store.appendAuditEntry({
      entryId: `aud_${crypto.randomBytes(6).toString("hex")}`,
      eventType: "SESSION_CLOSED",
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      payload: { actionCount: session.actionCount, blockedCount: session.blockedCount },
      signer: this.signer,
    });
    return session;
  }

  verifyReceipt(receipt: PageExecutionReceipt, expectedPublicKeyHex?: string): { valid: boolean; reason?: string } {
    return verifyExecutionReceiptSignature(receipt, expectedPublicKeyHex ?? this.signer.publicKeyHex);
  }

  async verifyAuditChain(): Promise<AuditChainVerification> {
    const entries = await this.store.listAuditEntries();
    const errors: string[] = [];
    let expectedPrev = GENESIS_HASH;
    let expectedSeq = 1;

    for (const entry of entries) {
      if (entry.seq !== expectedSeq) {
        errors.push(`Sequence gap at seq=${entry.seq}, expected ${expectedSeq}`);
      }
      if (entry.previousHash !== expectedPrev) {
        errors.push(`Hash chain break at seq=${entry.seq}`);
      }
      const recomputed = computeAuditEntryHash({
        seq: entry.seq,
        entryId: entry.entryId,
        eventType: entry.eventType,
        sessionId: entry.sessionId,
        agentDid: entry.agentDid,
        payloadJson: entry.payloadJson,
        previousHash: entry.previousHash,
        createdAt: entry.createdAt,
      });
      if (recomputed !== entry.entryHash) {
        errors.push(`Payload hash mismatch at seq=${entry.seq}`);
      }
      if (
        entry.signerKeyId === this.signer.keyId &&
        !verifyAuditSignature(this.signer.publicKeyHex, entry.entryHash, entry.signatureHex)
      ) {
        errors.push(`Invalid Ed25519 signature at seq=${entry.seq}`);
      }
      expectedPrev = entry.entryHash;
      expectedSeq = entry.seq + 1;
    }

    return {
      valid: errors.length === 0,
      checkedEntries: entries.length,
      headHash: expectedPrev,
      errors,
    };
  }

  async getOverview(): Promise<NexusLinkOverview> {
    const [sessions, receipts, blocks, audit] = await Promise.all([
      this.store.listSessions(50),
      this.store.listReceipts(30),
      this.store.listSecurityBlocks(30),
      this.verifyAuditChain(),
    ]);
    const totalActions = sessions.reduce((acc, s) => acc + s.actionCount, 0);
    const activeSessions = sessions.filter((s) => s.status === "ACTIVE").length;
    return {
      totalSessions: sessions.length,
      activeSessions,
      totalActions,
      totalReceipts: receipts.length,
      totalSecurityBlocks: blocks.length,
      driverDefault: this.defaultDriver,
      auditChainValid: audit.valid,
      auditEntries: audit.checkedEntries,
      signerKeyId: this.signer.keyId,
      signerPublicKeyHex: this.signer.publicKeyHex,
      recentSessions: sessions.slice(0, 12),
      recentReceipts: receipts.slice(0, 12),
      recentBlocks: blocks.slice(0, 12),
    };
  }

  async seedDemoFleet(): Promise<number> {
    const existing = await this.store.listSessions(1);
    if (existing.length > 0) return 0;

    const demoHtml = `<!doctype html><html><head><title>SEC EDGAR 10-K Filings Portal</title>
      <meta name="description" content="Verified institutional filing index for autonomous financial extraction.">
      <script type="application/ld+json">{"@type":"Dataset","issuer":"NVDA","filing":"10-K","fy":2026}</script>
      </head><body>
      <h1>Institutional 10-K Filings Index</h1>
      <form action="https://sec.gov/search" method="GET">
        <input name="ticker" placeholder="Ticker Symbol" value="NVDA" />
        <button type="submit">Query Filing</button>
      </form>
      <table><tr><th>Ticker</th><th>Form</th><th>Revenue ($B)</th></tr><tr><td>NVDA</td><td>10-K</td><td>130.5</td></tr></table>
      <a href="https://sec.gov/edgar/nvda-10k">Download XBRL Package</a>
      </body></html>`;

    const extracted = extractDomSnapshot({
      url: "https://sec.gov/edgar/search",
      finalUrl: "https://sec.gov/edgar/search",
      httpStatus: 200,
      contentType: "text/html",
      bodyText: demoHtml,
      latencyMs: 42,
    });

    const now = new Date().toISOString();
    const session: BrowserSessionRecord = {
      sessionId: "nxs_demo_sec_crawler_01",
      agentDid: "did:trustchain:mainnet:AlphaQuantHedgeAgent01",
      agentName: "AlphaQuant-SEC-Navigator",
      taskLabel: "Extract Q4 10-K XBRL Financial Tables",
      driver: "http-dom",
      status: "ACTIVE",
      policy: {
        allowedDomains: ["sec.gov", "edgar.sec.gov"],
        blockedDomains: ["metadata.google.internal"],
        maxActionsPerMinute: 60,
        maxResponseBytes: 2_000_000,
        allowLocalhost: false,
      },
      currentUrl: "https://sec.gov/edgar/search",
      currentTitle: extracted.snapshot.title,
      lastSnapshot: extracted.snapshot,
      actionCount: 3,
      blockedCount: 1,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
    };

    this.pool.registerSession(session.sessionId, session.agentDid);
    await this.store.saveSession(session);
    const receipt = signExecutionReceipt(this.signer, {
      receiptId: "rcpt_demo_sec_10k_01",
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      actionType: "NAVIGATE",
      targetRef: null,
      url: "https://sec.gov/edgar/search",
      finalUrl: "https://sec.gov/edgar/search",
      httpStatus: 200,
      domSha256: extracted.snapshot.domSha256,
      extractedDataSha256: sha256Hex(canonicalJson(extracted.snapshot.tables)),
      accessibilityNodeCount: extracted.snapshot.accessibilityTree.length,
      issuedAt: now,
    });
    await this.store.saveReceipt(receipt);
    await this.store.saveSecurityBlock({
      blockId: "blk_demo_ssrf_01",
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      attemptedUrl: "http://169.254.169.254/latest/meta-data/",
      rule: "SSRF_CLOUD_METADATA",
      reason: "Blocked cloud instance metadata endpoint '169.254.169.254'.",
      blockedAt: now,
    });
    await this.store.appendAuditEntry({
      entryId: "aud_demo_seed_01",
      eventType: "PAGE_NAVIGATED",
      sessionId: session.sessionId,
      agentDid: session.agentDid,
      payload: { receiptId: receipt.receiptId, seeded: true },
      signer: this.signer,
      createdAt: now,
    });

    return 1;
  }
}
