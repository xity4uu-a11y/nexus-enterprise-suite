import { NexusDepinRouter } from "./router";
import { A2AClearUsdcTreasuryAdapter, type SupportedUsdcChain } from "./usdc-treasury";

async function main(): Promise<void> {
  const port = Number(process.env.NEXUS_ROUTER_PORT ?? process.env.PORT ?? 3200);
  const host = process.env.HOSTNAME ?? "0.0.0.0";
  const chainEnv = (process.env.NEXUS_USDC_CHAIN ?? "base-mainnet") as SupportedUsdcChain;
  const treasuryFeeBps = Number(process.env.NEXUS_PROTOCOL_FEE_BPS ?? 50);

  const usdcTreasury = new A2AClearUsdcTreasuryAdapter({
    chain: chainEnv,
    treasuryContractAddress: process.env.NEXUS_TREASURY_CONTRACT?.trim() || undefined,
    treasuryFeeBps,
  });

  const router = new NexusDepinRouter({
    protocolFeeBps: treasuryFeeBps,
    requestFeeMicroUsd: Number(process.env.NEXUS_REQUEST_FEE_MICRO_USDC ?? 2_000),
    uptimeRewardMicroUsdc: Number(process.env.NEXUS_UPTIME_REWARD_MICRO_USDC ?? 200),
    autoSettleOnReward: process.env.NEXUS_AUTO_SETTLE_USDC === "true",
    usdcTreasury,
  });

  const url = await router.listen(port, host);
  process.stdout.write(
    `[nexus-router] DePIN Mesh Router & USDC Treasury Engine listening on ${url} | Chain=${usdcTreasury.chain} (${usdcTreasury.usdcTokenAddress})\n`
  );

  const shutdown = async () => {
    await router.close();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}

main().catch((err) => {
  process.stderr.write(`[nexus-router] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
