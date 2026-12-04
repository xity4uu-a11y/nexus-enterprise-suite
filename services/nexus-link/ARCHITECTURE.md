# Platform #5: Nexus Link — Headless Browser Engine (*Chrome for AI*)

## 1. Mission & Role in the 7-Platform Agent Economy
**Nexus Link** is the deterministic, security-hardened web interface that gives autonomous agents real-world internet execution without fragile pixel-scraping or unguarded host egress:
- **TrustChain ID (Platform #3) Pre-Flight Gating:** Every browser session requires a verified Ed25519 Agent DID (`minReputationScore >= 500` by default). Globally `KILLED` or `REVOKED` agents are blocked immediately (`403 TRUSTCHAIN_KYC_REJECTED`).
- **AegisGate (Platform #1) Safety & SSRF Firewall:** Every navigation and HTTP redirect hop passes through a fail-closed URL/IP firewall blocking private RFC1918 networks, loopback (`127.0.0.0/8`, `::1`), cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`), non-HTTP schemes (`file://`, `javascript:`, `data:`), and policy-denied domains.
- **Structured Agent Accessibility Tree (`@e1`, `@e2`, ...):** Converts raw HTML into compact semantic landmarks, headings, forms, tables, JSON-LD entities, and stable element refs (`@e1`, `@e2`, ...) so LLM agents navigate, fill forms, click links, and extract structured records deterministically at a fraction of token cost.
- **Cryptographic Page Execution Receipts (Ed25519):** Every navigation and interaction produces a signed receipt (`domSha256`, `extractedDataSha256`, `finalUrl`, `httpStatus`, `agentDid`, `signatureHex`) that feeds directly into **SkillSwap DAO** delivery proofs, **A2A Clear** settlement metadata, and **Synapse Net** verified citations.

## 2. Pluggable Driver Architecture
- **`http-dom` (`BuiltInHttpDomDriver`):** Zero-binary, sandbox-safe HTTP + HTML/DOM accessibility engine with per-session cookie jar, hop-by-hop redirect SSRF validation, form submission, link clicking, and structured extraction.
- **`cdp-playwright` (`CdpPlaywrightDriver`):** Connects to remote headless Chromium (`NEXUS_CDP_URL`) or locally provisioned Chromium (`ENABLE_CHROMIUM=true` in Docker) for heavy SPA JavaScript execution when enabled.

## 3. Dual Storage & Tamper-Evident Audit Chain
- **Local / Dev:** Node `node:sqlite` (`WAL` mode) with `BEFORE UPDATE` and `BEFORE DELETE` SQL triggers protecting `browser_audit_log`.
- **Enterprise HA:** PostgreSQL (`pg.Pool`) in isolated `nexus_link` schema with PL/pgSQL append-only triggers and `pg_advisory_xact_lock(7281946505)` ensuring strict linear hash-chain ordering across replicas.

## 4. API Surface (`:3005`)
- `GET /` — Live Dark-Mode Headless Browser Fleet & DOM Accessibility Inspector Dashboard (zero external CDNs).
- `GET /api/health` — Liveness, storage backend, driver mode, audit chain status.
- `GET /api/metrics` — Prometheus metrics (`METRICS_TOKEN` protected).
- `GET /api/v1/overview` — Fleet KPIs, active sessions, recent receipts, SSRF blocks.
- `POST /api/v1/sessions` — Spawn TrustChain-verified headless browser session with domain allowlist/denylist.
- `GET /api/v1/sessions` / `GET /api/v1/sessions/:id` / `DELETE /api/v1/sessions/:id` — Inspect or close sessions.
- `POST /api/v1/sessions/:id/navigate` — Navigate URL with SSRF firewall + DOM/A11y extraction + Ed25519 Execution Receipt.
- `POST /api/v1/sessions/:id/act` — Execute `click`, `fill`, `extract`, or `snapshot` by deterministic `@eN` ref.
- `GET /api/v1/receipts` / `POST /api/v1/receipts/verify` — Inspect and cryptographically verify Ed25519 Page Execution Receipts.
- `GET /api/v1/audit/verify` — Full SHA-256 + Ed25519 hash-chain integrity audit.
