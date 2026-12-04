import { createDreamForgeServer } from "./api";
import { DreamForgeEngine } from "./forge";

function isDemoSeedEnabled(): boolean {
  const raw = process.env.DREAMFORGE_ENABLE_DEMO_SEED?.trim().toLowerCase();
  if (raw) return raw === "1" || raw === "true";
  return process.env.NODE_ENV !== "production";
}

async function main(): Promise<void> {
  const port = Number(process.env.DREAMFORGE_PORT ?? process.env.PORT ?? 3007);
  const host = process.env.HOSTNAME ?? "0.0.0.0";

  const engine = new DreamForgeEngine();
  await engine.initialize();

  if (isDemoSeedEnabled()) {
    const seeded = await engine.seedDemoFoundry();
    if (seeded > 0) {
      process.stdout.write(`[dreamforge] Seeded ${seeded} synthetic datasets & commercial licenses.\n`);
    }
  }

  const server = createDreamForgeServer(engine);
  server.listen(port, host, () => {
    process.stdout.write(
      `[dreamforge] Synthetic Data & Physics Dashboard listening on http://${host}:${port} (backend=${engine.store.backend}, keyId=${engine.signer.keyId})\n`
    );
  });

  const shutdown = (signal: NodeJS.Signals) => {
    process.stdout.write(`[dreamforge] Received ${signal}, draining connections...\n`);
    server.close(async () => {
      try {
        await engine.close();
      } catch (err) {
        process.stderr.write(
          `[dreamforge] Error closing store: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
      process.exit(0);
    });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  process.stderr.write(`[dreamforge] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
