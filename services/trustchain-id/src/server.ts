import { createTrustChainServer } from "./api";
import { TrustChainRegistry } from "./registry";

function isDemoSeedEnabled(): boolean {
  const raw = process.env.TRUSTCHAIN_ENABLE_DEMO_SEED?.trim().toLowerCase();
  if (raw) return raw === "1" || raw === "true";
  return process.env.NODE_ENV !== "production";
}

async function main(): Promise<void> {
  const port = Number(process.env.TRUSTCHAIN_PORT ?? process.env.PORT ?? 3003);
  const host = process.env.HOSTNAME ?? "0.0.0.0";

  const registry = new TrustChainRegistry();
  await registry.initialize();

  if (isDemoSeedEnabled()) {
    const seeded = await registry.seedEnterpriseDemoFleet();
    if (seeded > 0) {
      process.stdout.write(`[trustchain-id] Seeded ${seeded} enterprise demo Machine KYC identities.\n`);
    }
  }

  const server = createTrustChainServer(registry);

  server.listen(port, host, () => {
    process.stdout.write(
      `[trustchain-id] Machine KYC Dashboard & API listening on http://${host}:${port} (backend=${registry.store.backend}, keyId=${registry.registryKeyId})\n`
    );
  });

  const shutdown = (signal: NodeJS.Signals) => {
    process.stdout.write(`[trustchain-id] Received ${signal}, draining connections...\n`);
    server.close(async () => {
      try {
        await registry.close();
      } catch (err) {
        process.stderr.write(
          `[trustchain-id] Error closing store: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
      process.exit(0);
    });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  process.stderr.write(`[trustchain-id] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
