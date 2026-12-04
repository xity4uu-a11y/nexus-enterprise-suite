import { createSkillSwapServer } from "./api";
import { SkillSwapEngine } from "./marketplace";

function isDemoSeedEnabled(): boolean {
  const raw = process.env.SKILLSWAP_ENABLE_DEMO_SEED?.trim().toLowerCase();
  if (raw) return raw === "1" || raw === "true";
  return process.env.NODE_ENV !== "production";
}

async function main(): Promise<void> {
  const port = Number(process.env.SKILLSWAP_PORT ?? process.env.PORT ?? 3004);
  const host = process.env.HOSTNAME ?? "0.0.0.0";

  const engine = new SkillSwapEngine();
  await engine.initialize();

  if (isDemoSeedEnabled()) {
    const seeded = await engine.seedDemoMarketplace();
    if (seeded > 0) {
      process.stdout.write(`[skillswap-dao] Seeded ${seeded} verified marketplace skills.\n`);
    }
  }

  const server = createSkillSwapServer(engine);
  server.listen(port, host, () => {
    process.stdout.write(
      `[skillswap-dao] Marketplace Dashboard & API listening on http://${host}:${port} (backend=${engine.store.backend}, keyId=${engine.signer.keyId})\n`
    );
  });

  const shutdown = (signal: NodeJS.Signals) => {
    process.stdout.write(`[skillswap-dao] Received ${signal}, draining connections...\n`);
    server.close(async () => {
      try {
        await engine.close();
      } catch (err) {
        process.stderr.write(
          `[skillswap-dao] Error closing store: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
      process.exit(0);
    });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  process.stderr.write(`[skillswap-dao] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
