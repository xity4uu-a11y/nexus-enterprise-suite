"use client";

import { AlertTriangle, CheckCircle2, Flame, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { triggerByzantineSlashingLab, truncateMiddle, type SlashingSimulationResult } from "@/lib/api";

interface SecurityLabTabProps {
  routerUrl: string;
  onNotify: (variant: "success" | "error", title: string, detail?: string) => void;
}

export function SecurityLabTab({ routerUrl, onNotify }: SecurityLabTabProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [sim, setSim] = useState<SlashingSimulationResult | null>(null);

  async function handleSimulateAttack() {
    setIsRunning(true);
    try {
      const result = await triggerByzantineSlashingLab(routerUrl);
      setSim(result);
      onNotify(
        "success",
        `Byzantine Forgery Caught! Rogue Node Slashed (-450 Rep · $2,500 Bond Burned)`,
        `Solidity selector ${result.slashedNode.solidityMarkSlashedSelector} · ${result.slashedNode.slashId}`
      );
    } catch (err) {
      onNotify("error", "Slashing simulation failed", err instanceof Error ? err.message : undefined);
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 pt-6 sm:px-6">
      <div className="nexus-card rounded-3xl p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fce8e6] px-3 py-1 text-xs font-medium text-[#c5221f]">
              <ShieldAlert className="h-3.5 w-3.5" />
              Live Adversarial Security Arena · Zero Trust Verification
            </span>
            <h1 className="mt-3 text-2xl font-semibold text-[#202124]">
              3-Node Byzantine Consensus &amp; Automated Slashing Lab
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#5f6368]">
              Don&apos;t take our word for security — trigger a live forged-data attack right now. Watch 2 honest DePIN
              nodes outvote a rogue spoofer via SHA-256 + zkTLS consensus, automatically slashing its TrustChain
              reputation below <code className="text-[#202124]">500</code>, burning{" "}
              <strong className="text-[#202124]">50% ($2,500)</strong> of its collateral bond, and emitting{" "}
              <code className="text-[#1a73e8]">A2AClearEscrow.markNodeSlashed()</code> calldata.
            </p>
          </div>

          <button
            type="button"
            disabled={isRunning}
            onClick={() => void handleSimulateAttack()}
            className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#d93025] px-5 py-3 text-sm font-medium text-white shadow-xs transition hover:bg-[#b31412] disabled:bg-[#dadce0]"
          >
            {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flame className="h-4 w-4" />}
            Inject Rogue Byzantine Attack
          </button>
        </div>
      </div>

      {sim ? (
        <div className="space-y-4">
          {/* 3-Node Quorum Comparison */}
          <div className="nexus-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e8eaed] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#202124]">
                  3-Node Quorum Hash Verification ({sim.simulationId})
                </h2>
                <p className="font-mono text-xs text-[#5f6368]">Target: {sim.targetUrl}</p>
              </div>
              <span className="rounded-full bg-[#e6f4ea] px-3 py-1 text-xs font-semibold text-[#137333]">
                2-of-3 Honest Consensus Protected Client
              </span>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              {sim.quorum.map((q) => {
                const isRogue = q.status === "BYZANTINE_FORGERY";
                return (
                  <div
                    key={q.nodeDid}
                    className={`rounded-2xl border p-4 ${
                      isRogue
                        ? "border-[#fad2cf] bg-[#fce8e6]/60"
                        : "border-[#ceead6] bg-[#e6f4ea]/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#202124]">{q.nodeLabel}</span>
                      {isRogue ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-[#d93025]" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[#137333]" />
                      )}
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-[#5f6368]">{truncateMiddle(q.nodeDid, 20, 8)}</p>
                    <div className="mt-3 rounded-lg bg-white/90 p-2 font-mono text-[10px] break-all text-[#202124]">
                      DOM SHA-256: {q.domSha256.slice(0, 26)}...
                    </div>
                    <p
                      className={`mt-2 text-[11px] font-semibold ${
                        isRogue ? "text-[#c5221f]" : "text-[#137333]"
                      }`}
                    >
                      {isRogue ? "FORGED HASH DETECTED -> SLASHED" : "AUTHENTIC MAJORITY -> PAID 99.5%"}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Slashing Penalty & Solidity On-Chain Enforcement */}
          <div className="nexus-card rounded-2xl p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#c5221f]">
              <ShieldCheck className="h-5 w-5" />
              Automated Slashing Execution &amp; On-Chain Enforcement Payload
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[#f8f9fa] p-3">
                <p className="text-[11px] text-[#5f6368]">Reputation Penalty</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#d93025]">
                  {sim.slashedNode.reputationBefore} → {sim.slashedNode.reputationAfter}
                </p>
              </div>
              <div className="rounded-xl bg-[#f8f9fa] p-3">
                <p className="text-[11px] text-[#5f6368]">Collateral Burned (50%)</p>
                <p className="mt-1 font-mono text-base font-semibold text-[#b06000]">
                  ${sim.slashedNode.burnedBondUsd.toLocaleString()}.00
                </p>
              </div>
              <div className="rounded-xl bg-[#f8f9fa] p-3">
                <p className="text-[11px] text-[#5f6368]">Solidity Selector</p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#1a73e8]">
                  {sim.slashedNode.solidityMarkSlashedSelector}
                </p>
              </div>
              <div className="rounded-xl bg-[#f8f9fa] p-3">
                <p className="text-[11px] text-[#5f6368]">Router Status</p>
                <p className="mt-1 font-mono text-sm font-semibold text-[#c5221f]">PERMANENTLY EVICTED</p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-[#dadce0] bg-[#f8f9fa] p-3.5 font-mono text-[11px] text-[#3c4043]">
              <p className="break-all">Slashed Node Wallet: {sim.slashedNode.evmWallet}</p>
              <p className="break-all">Slash Proof ID: {sim.slashedNode.slashId}</p>
              <p className="break-all">
                A2AClearEscrow.sol Event Topic0 (NodeSlashedOnChain): {sim.slashedNode.solidityNodeSlashedTopic0}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="nexus-card-subtle rounded-2xl p-5">
            <p className="text-xs font-semibold text-[#202124]">1. Zero-Trust Sybil Defense</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
              Proof-of-Physical-Address (PoPA) uniqueness + minimum $1,000 collateral bond + TrustChain reputation &gt;500
              prevents Sybil farms from controlling quorum.
            </p>
          </div>
          <div className="nexus-card-subtle rounded-2xl p-5">
            <p className="text-xs font-semibold text-[#202124]">2. Cryptographic Truth Over Words</p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
              Honest agents are never censored for opinions — slashing triggers strictly on provable cryptographic
              forgery (mismatched DOM SHA-256 / invalid zkTLS proofs).
            </p>
          </div>
          <div className="nexus-card-subtle rounded-2xl p-5">
            <p className="text-xs font-semibold text-[#202124]">
              3. On-Chain <code className="font-mono text-[#1a73e8]">NodeSlashed()</code> Lock
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
              <code className="font-mono text-[#202124]">A2AClearEscrow.sol</code> &amp;{" "}
              <code className="font-mono text-[#202124]">NodePayoutDistributor.sol</code> revert any future claim from a
              slashed wallet with custom error <code className="font-mono text-[#c5221f]">NodeSlashed()</code> and
              forfeit pending balances to Treasury.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
