# Contributing to Nexus A2A-402

Thank you for your interest in building sovereign autonomous agent infrastructure!

## Ways to Contribute
1. **Run a Sovereign DePIN Node:** Spin up `services/nexus-node` locally or on Akash Network (`deploy/akash/deploy.sdl.yaml`).
2. **Add MCP Tools or Google A2A Skills:** Extend `services/nexus-mcp/src/server.mjs` or `services/nexus-router/src/a2a-protocol.ts`.
3. **Improve the Real Chrome CDP AI Browser:** Enhance Set-of-Mark detection, AXTree compression, or deterministic replay in `services/nexus-router/src/cdp-browser.ts`.
4. **Smart Contract Hardening:** Add Foundry/Hardhat fuzz tests and security reviews under `contracts/`.

## Development Workflow
1. Fork the repository and create a topic branch (`feat/your-feature` or `fix/your-bug`).
2. Run the relevant test suites before opening a PR:
   ```bash
   cd services/nexus-router && npm test
   cd ../../contracts && npx hardhat test
   cd ../apps/node-dashboard && npm run build
   ```
3. **Never commit secrets, `.env` files, private keys, or wallet seed files.** All local secrets belong strictly in gitignored `.env` files.
4. Open a pull request with a clear summary of what changed and the exact test output.

## Security Disclosures
Please do **not** open public issues for exploitable smart-contract or SSRF vulnerabilities. Report security issues privately via GitHub Security Advisories on this repository.
