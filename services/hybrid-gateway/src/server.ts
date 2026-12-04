import { HybridAccessGateway } from "./gateway";

async function main(): Promise<void> {
  const port = Number(process.env.HYBRID_GATEWAY_PORT ?? process.env.PORT ?? 8080);
  const host = process.env.HOSTNAME ?? "0.0.0.0";
  const gateway = new HybridAccessGateway();
  const server = gateway.createHttpServer();

  server.listen(port, host, () => {
    process.stdout.write(
      `[hybrid-gateway] 3-Layer Hybrid Access Control Plane listening on http://${host}:${port} (${gateway.routes.length} routes)\n`
    );
  });

  const shutdown = (signal: NodeJS.Signals) => {
    process.stdout.write(`[hybrid-gateway] Received ${signal}, draining...\n`);
    server.close(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch((err) => {
  process.stderr.write(`[hybrid-gateway] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
