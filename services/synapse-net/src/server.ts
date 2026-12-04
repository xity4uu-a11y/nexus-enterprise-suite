import { createSynapseServer } from "./api";
import { SynapseNetEngine } from "./network";

function isDemoSeedEnabled(): boolean {
  const raw = process.env.SYNAPSE_NET_ENABLE_DEMO_SEED?.trim().toLowerCase();
  if (raw) return raw === "1" || raw === "true";
  return process.env.NODE_ENV !== "production";
}

async function main(): Promise<void> {
  const port = Number(process.env.SYNAPSE_NET_PORT ?? process.env.PORT ?? 3006);
  const host = process.env.HOSTNAME ?? "0.0.0.0";

  const engine = new SynapseNetEngine();
  await engine.initialize();

  if (isDemoSeedEnabled()) {
    const seeded = await engine.seedDemoKnowledgeGraph();
    if (seeded > 0) {
      process.stdout.write(`[synapse-net] Seeded ${seeded} collective intelligence nodes.\n`);
    }
  }

  const server = createSynapseServer(engine);
  server.listen(port, host, () => {
    process.stdout.write(
      `[synapse-net] Knowledge Graph Dashboard & API listening on http://${host}:${port} (backend=${engine.store.backend}, keyId=${engine.signer.keyId})\n`
    );
  });

  const shutdown = (signal: NodeJS.Signals) => {
    process.stdout.write(`[synapse-net] Received ${signal}, draining connections...\n`);
    server.close(async () => {
      try {
        await engine.close();
      } catch (err) {
        process.stderr.write(
          `[synapse-net] Error closing store: ${err instanceof Error ? err.message : String(err)}\n`
        );
      }
      process.exit(0);
    });
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  process.stderr.write(`[synapse-net] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
