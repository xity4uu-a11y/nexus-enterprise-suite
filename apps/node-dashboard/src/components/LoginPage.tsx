"use client";

import {
  AlertCircle,
  Eye,
  EyeOff,
  FileKey2,
  Globe2,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  authenticateWithSeed,
  DEFAULT_ROUTER_URL,
  getDefaultRouterUrl,
  NexusApiError,
  type NodeOperatorStats,
  type OperatorAuthSession,
} from "@/lib/api";
import { createDemoSandboxSession } from "@/lib/demo-sandbox";
import {
  deriveIdentityFromSeedHex,
  deriveSeedHexFromWalletSignature,
  generateRandomSeedHex,
  SEED_HEX_REGEX,
} from "@/lib/ed25519";

interface LoginPageProps {
  onAuthenticated: (payload: { session: OperatorAuthSession; stats: NodeOperatorStats }) => void;
}

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
    };
  }
}

export function LoginPage({ onAuthenticated }: LoginPageProps) {
  const [seedHex, setSeedHex] = useState("");
  const [showSeed, setShowSeed] = useState(false);
  const [routerUrl, setRouterUrl] = useState(DEFAULT_ROUTER_URL);

  useEffect(() => {
    setRouterUrl(getDefaultRouterUrl());
  }, []);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [authStep, setAuthStep] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cleanedSeed = seedHex.trim().replace(/^0x/i, "");

  const derivedIdentity = useMemo(() => {
    if (!SEED_HEX_REGEX.test(cleanedSeed)) return null;
    try {
      return deriveIdentityFromSeedHex(cleanedSeed);
    } catch {
      return null;
    }
  }, [cleanedSeed]);

  async function handleLiveLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    if (!derivedIdentity) {
      setErrorMessage("Enter a valid 64-character hex seed from ~/.nexus-node/operator-seed.hex.");
      return;
    }

    setIsAuthenticating(true);
    setAuthStep("Signing single-use nonce locally with Ed25519...");
    try {
      const result = await authenticateWithSeed({
        routerUrl: routerUrl.trim() || DEFAULT_ROUTER_URL,
        seedHex: cleanedSeed,
      });
      onAuthenticated(result);
    } catch (err) {
      if (err instanceof NexusApiError) {
        setErrorMessage(`${err.message} [${err.code}]`);
      } else if (err instanceof TypeError) {
        setErrorMessage(
          `Cannot reach nexus-router at ${routerUrl}. Start nexus-router locally or try Interactive Sandbox below.`
        );
      } else {
        setErrorMessage(err instanceof Error ? err.message : "Authentication failed.");
      }
    } finally {
      setIsAuthenticating(false);
      setAuthStep(null);
    }
  }

  async function handleConnectBrowserWallet() {
    setErrorMessage(null);
    if (typeof window === "undefined" || !window.ethereum) {
      setErrorMessage(
        "No browser wallet detected (MetaMask / Coinbase Wallet). Paste operator-seed.hex or upload your key file instead."
      );
      return;
    }
    try {
      setIsAuthenticating(true);
      setAuthStep("Requesting deterministic signature from browser wallet...");
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as string[];
      const account = accounts[0];
      if (!account) throw new Error("No wallet account selected.");
      const domainPrompt = `Authorize Nexus DePIN Operator Identity\nWallet: ${account}\nScope: Ed25519 Key Derivation v1`;
      const sig = (await window.ethereum.request({
        method: "personal_sign",
        params: [domainPrompt, account],
      })) as string;
      const derivedSeed = await deriveSeedHexFromWalletSignature(sig);
      setSeedHex(derivedSeed);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Wallet connection rejected.");
    } finally {
      setIsAuthenticating(false);
      setAuthStep(null);
    }
  }

  async function handleSeedFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    try {
      const content = (await file.text()).trim();
      setSeedHex(content);
    } catch {
      setErrorMessage("Could not read seed file.");
    } finally {
      e.target.value = "";
    }
  }

  function handleSandboxPreview() {
    setErrorMessage(null);
    const activeSeed = SEED_HEX_REGEX.test(cleanedSeed) ? cleanedSeed : generateRandomSeedHex();
    const demo = createDemoSandboxSession(activeSeed);
    onAuthenticated(demo);
  }

  async function handleQuickConnectLocalNode() {
    const localFrankfurtSeed = "4444444444444444444444444444444444444444444444444444444444444444";
    setSeedHex(localFrankfurtSeed);
    setErrorMessage(null);
    setIsAuthenticating(true);
    setAuthStep("Signing challenge for local Frankfurt DePIN node...");
    try {
      const result = await authenticateWithSeed({
        routerUrl: routerUrl.trim() || DEFAULT_ROUTER_URL,
        seedHex: localFrankfurtSeed,
      });
      onAuthenticated(result);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Local Frankfurt node not running. Try Interactive Sandbox instead."
      );
    } finally {
      setIsAuthenticating(false);
      setAuthStep(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#f8f9fa]">
      {/* Clean Google-style Top Navigation */}
      <header className="border-b border-[#dadce0] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1a73e8] text-sm font-bold text-white">
              N
            </div>
            <span className="text-[17px] font-semibold tracking-tight text-[#202124]">Nexus</span>
            <span className="hidden rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-xs font-medium text-[#1a73e8] sm:inline-block">
              Decentralized Agent Network
            </span>
          </div>
          <Link
            href="/feed"
            className="inline-flex items-center gap-2 rounded-full border border-[#dadce0] bg-white px-4 py-2 text-xs font-medium text-[#1a73e8] transition hover:bg-[#e8f0fe]"
          >
            <Globe2 className="h-4 w-4" />
            Explore Commons, Marketplace &amp; Browser
          </Link>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col justify-center px-4 py-12 sm:px-6 lg:py-16">
        <div className="grid items-center gap-12 lg:grid-cols-12">
          {/* Left Editorial Introduction */}
          <section className="space-y-6 lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#e6f4ea] px-3 py-1 text-xs font-medium text-[#137333]">
              <ShieldCheck className="h-3.5 w-3.5" />
              AWS-Free Community Infrastructure · Circle USDC Payouts
            </div>

            <h1 className="text-3xl font-semibold tracking-tight text-[#202124] sm:text-[42px] sm:leading-[1.15]">
              Node Operator Console
            </h1>

            <p className="max-w-xl text-[15px] leading-relaxed text-[#5f6368]">
              Sign in passwordlessly with your node&apos;s Ed25519 identity to monitor live uptime, TrustChain
              reputation, bonded collateral, and claim automated <strong className="font-semibold text-[#202124]">99.5% USDC</strong>{" "}
              micro-payouts directly to your wallet.
            </p>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="nexus-card-subtle rounded-2xl p-4">
                <p className="text-xs font-semibold text-[#202124]">Local-Only Cryptographic Signing</p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
                  Your 32-byte <code className="rounded bg-[#f1f3f4] px-1 py-0.5 text-[#202124]">operator-seed.hex</code>{" "}
                  never leaves your browser. Only a detached Ed25519 challenge signature is sent to the router.
                </p>
              </div>
              <div className="nexus-card-subtle rounded-2xl p-4">
                <p className="text-xs font-semibold text-[#202124]">Immutable On-Chain Settlements</p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#5f6368]">
                  Verified zkTLS executions and signed 30s heartbeats accrue micro-USDC with an automatic{" "}
                  <code className="rounded bg-[#f1f3f4] px-1 py-0.5 text-[#202124]">0.50%</code> protocol fee split.
                </p>
              </div>
            </div>

            <div className="pt-1">
              <Link
                href="/feed"
                className="inline-flex items-center gap-2 rounded-full bg-[#e8f0fe] px-5 py-2.5 text-sm font-medium text-[#1a73e8] transition hover:bg-[#d2e3fc]"
              >
                <Globe2 className="h-4 w-4" />
                Open Public Research Feed, Agent Hiring &amp; Nexus Browser →
              </Link>
            </div>
          </section>

          {/* Right Google-Clean Login Card */}
          <section className="lg:col-span-6">
            <div className="nexus-card rounded-3xl p-6 sm:p-8">
              <div className="flex items-center justify-between border-b border-[#e8eaed] pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#e8f0fe] text-[#1a73e8]">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-[#202124]">Ed25519 DID Sign-In</h2>
                    <p className="text-xs text-[#5f6368]">Passwordless challenge-response authentication</p>
                  </div>
                </div>
                <span className="rounded-full bg-[#f1f3f4] px-2.5 py-1 font-mono text-[11px] font-medium text-[#5f6368]">
                  RFC 8032
                </span>
              </div>

              <form onSubmit={handleLiveLogin} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="router-url" className="block text-xs font-medium text-[#3c4043]">
                    DePIN Router Endpoint
                  </label>
                  <input
                    id="router-url"
                    type="url"
                    value={routerUrl}
                    onChange={(e) => setRouterUrl(e.target.value)}
                    placeholder="http://127.0.0.1:3200"
                    className="mt-1.5 w-full rounded-xl border border-[#dadce0] bg-white px-3.5 py-2.5 font-mono text-xs text-[#202124] placeholder-[#80868b] outline-none transition focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/15"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="operator-seed" className="block text-xs font-medium text-[#3c4043]">
                      Operator Seed (<code className="text-[#1a73e8]">operator-seed.hex</code>)
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3c4043] transition hover:bg-[#f1f3f4]"
                      >
                        <Upload className="h-3 w-3" />
                        Upload .hex
                      </button>
                      <button
                        type="button"
                        onClick={() => setSeedHex(generateRandomSeedHex())}
                        className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#3c4043] transition hover:bg-[#f1f3f4]"
                      >
                        <FileKey2 className="h-3 w-3" />
                        Dev Seed
                      </button>
                    </div>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".hex,.txt"
                    onChange={handleSeedFileUpload}
                    className="hidden"
                  />

                  <div className="relative mt-1.5">
                    <input
                      id="operator-seed"
                      type={showSeed ? "text" : "password"}
                      value={seedHex}
                      onChange={(e) => setSeedHex(e.target.value)}
                      placeholder="Paste 64-character hex seed from ~/.nexus-node/operator-seed.hex"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pr-10 pl-3.5 font-mono text-xs text-[#202124] placeholder-[#80868b] outline-none transition focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSeed((v) => !v)}
                      aria-label={showSeed ? "Hide seed" : "Show seed"}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-[#5f6368] hover:bg-[#f1f3f4]"
                    >
                      {showSeed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {derivedIdentity ? (
                  <div className="rounded-xl border border-[#ceead6] bg-[#e6f4ea]/60 p-3.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-[#137333]">
                      <span>Locally Derived TrustChain DID</span>
                      <span className="font-mono">Ed25519 Verified</span>
                    </div>
                    <p className="mt-1 break-all font-mono text-xs text-[#202124]">{derivedIdentity.nodeDid}</p>
                    <p className="mt-1 truncate font-mono text-[11px] text-[#5f6368]">
                      PubKey: {derivedIdentity.publicKeyHex}
                    </p>
                  </div>
                ) : null}

                {errorMessage ? (
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#fad2cf] bg-[#fce8e6] p-3.5 text-xs text-[#c5221f]">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{errorMessage}</span>
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={isAuthenticating || !derivedIdentity}
                  className="flex w-full items-center justify-center gap-2 rounded-full bg-[#1a73e8] px-5 py-3 text-sm font-medium text-white shadow-sm transition hover:bg-[#1557b0] disabled:cursor-not-allowed disabled:bg-[#dadce0] disabled:text-[#80868b]"
                >
                  {isAuthenticating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {authStep ?? "Authenticating..."}
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" />
                      Sign Nonce &amp; Connect
                    </>
                  )}
                </button>
              </form>

              <div className="mt-4 grid gap-2.5 border-t border-[#e8eaed] pt-4 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void handleQuickConnectLocalNode()}
                  disabled={isAuthenticating}
                  className="flex items-center justify-center gap-2 rounded-full border border-[#ceead6] bg-[#e6f4ea]/70 px-4 py-2.5 text-xs font-semibold text-[#137333] transition hover:bg-[#e6f4ea]"
                >
                  <ShieldCheck className="h-4 w-4" />
                  1-Click Connect Frankfurt Node
                </button>

                <button
                  type="button"
                  onClick={handleConnectBrowserWallet}
                  disabled={isAuthenticating}
                  className="flex items-center justify-center gap-2 rounded-full border border-[#dadce0] bg-white px-4 py-2.5 text-xs font-medium text-[#3c4043] transition hover:bg-[#f1f3f4]"
                >
                  <Wallet className="h-4 w-4 text-[#1a73e8]" />
                  Connect Browser Wallet
                </button>
              </div>
              <button
                type="button"
                onClick={handleSandboxPreview}
                disabled={isAuthenticating}
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-full border border-[#dadce0] bg-[#f8f9fa] px-4 py-2 text-xs font-medium text-[#5f6368] transition hover:bg-[#f1f3f4] hover:text-[#202124]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Try Offline Interactive Sandbox
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
