import { NexusDepinNode } from "./node";

async function main(): Promise<void> {
  const port = Number(process.env.NEXUS_NODE_PORT ?? process.env.PORT ?? 3201);
  const host = process.env.HOSTNAME ?? "0.0.0.0";
  const routerUrl = process.env.NEXUS_ROUTER_URL?.trim();
  const hbIntervalMs = Number(process.env.NEXUS_HEARTBEAT_INTERVAL_MS ?? 30_000);

  const node = new NexusDepinNode({
    seedHex: process.env.NEXUS_NODE_SEED_HEX,
    geo: {
      region: process.env.NEXUS_NODE_REGION ?? "us-east",
      country: process.env.NEXUS_NODE_COUNTRY ?? "US",
      city: process.env.NEXUS_NODE_CITY ?? "New York",
      lat: Number(process.env.NEXUS_NODE_LAT ?? 40.7128),
      lon: Number(process.env.NEXUS_NODE_LON ?? -74.006),
    },
    collateralBondAddress: process.env.NEXUS_BOND_ADDRESS,
    collateralBondMicroUsd: Number(process.env.NEXUS_BOND_MICRO_USD ?? 5_000_000_000),
    allowLocalhost: process.env.NEXUS_NODE_ALLOW_LOCALHOST === "true",
  });

  const url = await node.listen(port, host);
  process.stdout.write(
    `[nexus-node] DePIN Worker listening on ${url} | DID=${node.identity.nodeDid} | Geo=${node.geo.region} (${node.geo.city})\n`
  );

  if (routerUrl) {
    const reg = await node.registerWithRouter(routerUrl);
    process.stdout.write(`[nexus-node] Router registration (${routerUrl}): status=${reg.status}\n`);
    node.startHeartbeats(routerUrl, hbIntervalMs);
  }

  const shutdown = async () => {
    await node.close();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}

main().catch((err) => {
  process.stderr.write(`[nexus-node] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
