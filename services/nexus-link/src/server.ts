import { createNexusLinkServer } from "./api";
import { NexusLinkEngine } from "./engine";

function isDemoSeedEnabled(): boolean {
  const raw = process.env.NEXUS_LINK_ENABLE_DEMO_SEED?.trim().toLowerCase();
  if (raw) return raw === "1" || raw === "true";
  return process.env.NODE_ENV !== "production";
}

async function main(): Promise<void> {
  const port = Number(process.env.NEXUS_LINK_PORT ?? process.env.PORT ?? 3005);
  const host = process.env.HOSTNAME ?? "0.0.0.0";

  const engine = new NexusLinkEngine();
  await engine.initialize();

  if (isDemoSeedEnabled()) {
    const seeded = await engine.seedDemoFleet();
    if (seeded > 0) {
      process.stdout.write(`[nexus-link] Seeded ${seeded} demo headless browser session(s).\n`);
    }
  }

  const server = createNexusLinkServer(engine);
  server.listen(port, host, () => {
    process.stdout.write(
      `[nexus-link] Headless Browser Dashboard & API listening on http://${host}:${port} (backend=${engine.store.backend}, driver=${engine.defaultDriver}, keyId=${engine.signer.keyId})\n`
    );
  });

  const shutdown = (signal: NodeJS.Signals) => {
    process.stdout.write(`[nexus-link] Received ${signal}, draining connections...\n`);
    server.close(async () => {
      try {
        await engine.close();
      } catch (err) {
        process.stderr.write(
          `[nexus-link] Error closing store: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
      process.exit(0);
    });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  process.stderr.write(`[nexus-link] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
