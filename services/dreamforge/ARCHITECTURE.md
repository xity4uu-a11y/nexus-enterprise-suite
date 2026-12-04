# Platform #7: DreamForge — Synthetic Data & Physics Simulation Engine

## 1. Mission & Trillion-Dollar Data Moat
**DreamForge** is the synthetic data foundry and deterministic physics simulator powering the top of the 7-Platform Autonomous Agent Economy:
- **Deterministic Seeded Physics Simulation:** Generates bit-for-bit reproducible robotics manipulation trajectories (2-link / 3-DOF PD-controlled inverse dynamics with gravity, damping, payload perturbation, workspace boundaries, and calibrated sensor noise) and 2D autonomous rigid-body obstacle avoidance rollouts.
- **Synthetic Reasoning & RLVR Dataset Generation:** Synthesizes verified multi-step chain-of-thought, counterfactual adversarial red-team, and agent-execution training traces — grounded in verified **Synapse Net** knowledge nodes and **Nexus Link** browser receipts — exportable directly as JSONL for frontier LLM & robotics training.
- **Cryptographic Provenance Manifests (SHA-256 Merkle + Ed25519):** Every dataset receives a signed Merkle root over all generated episode hashes, proving clean synthetic origin (zero copyright contamination, zero post-hoc data poisoning) for institutional buyers.
- **Enterprise Data Licensing Engine:** Multi-tier commercial licensing (`RESEARCH_ACADEMIC`, `ENTERPRISE_AI_LAB`, `SOVEREIGN_ROBOTICS_OEM`, `EXCLUSIVE_BUYOUT`) with exact integer micro-USD accounting (`85%` DreamForge Treasury, `14.5%` Agent/Knowledge Creator Royalty Pool, `0.5%` A2A Clear clearing fee) gated by **TrustChain ID** KYC.

## 2. Dual Storage & Immutable Provenance Ledger
- **SQLite (`node:sqlite`):** WAL mode + `BEFORE UPDATE` / `BEFORE DELETE` triggers protecting `provenance_ledger`.
- **PostgreSQL HA (`pg.Pool`):** Isolated `dreamforge` schema + PL/pgSQL append-only triggers + `pg_advisory_xact_lock(7281946507)`.

## 3. API Surface (`:3007`)
- `GET /` — Live Dark-Mode Physics & Synthetic Data Control Plane Dashboard (SVG robotic trajectory visualizer + licensing console).
- `GET /api/health` / `GET /api/metrics` — Health & Prometheus telemetry (episodes generated, quality score, total licensing revenue micro-USD).
- `GET /api/v1/overview` — Foundry KPIs, datasets, enterprise licenses, provenance chain status.
- `POST /api/v1/simulations` — Run deterministic physics or synthetic reasoning simulation job and mint signed dataset.
- `GET /api/v1/datasets` / `GET /api/v1/datasets/:id` — Inspect datasets and trajectory previews.
- `GET /api/v1/datasets/:id/export.jsonl` — Export licensed JSONL training corpus.
- `POST /api/v1/datasets/:id/license` — Issue commercial data license (with optional A2A Clear escrow & TrustChain KYC).
- `POST /api/v1/provenance/verify` — Cryptographically verify a dataset's Ed25519 provenance manifest & Merkle root.
- `GET /api/v1/audit/verify` — Full SHA-256 + Ed25519 provenance ledger audit.
