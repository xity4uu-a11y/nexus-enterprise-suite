import crypto from "node:crypto";
import { sha256Hex } from "./verify";

export type SupportedUsdcChain = "base-mainnet" | "arbitrum-one" | "base-sepolia";

export const USDC_CHAIN_CONFIG: Record<
  SupportedUsdcChain,
  {
    chainId: number;
    usdcTokenAddress: string;
    defaultTreasuryContract: string;
    defaultDistributorContract: string;
  }
> = {
  "base-mainnet": {
    chainId: 8453,
    // Official Circle Native USDC on Base Mainnet
    usdcTokenAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    defaultTreasuryContract: "0xA2AC1ea000000000000000000000000000008453",
    defaultDistributorContract: "0xDe910D1570000000000000000000000000008453",
  },
  "arbitrum-one": {
    chainId: 42161,
    // Official Circle Native USDC on Arbitrum One
    usdcTokenAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    defaultTreasuryContract: "0xA2AC1ea000000000000000000000000000042161",
    defaultDistributorContract: "0xDe910D1570000000000000000000000000042161",
  },
  "base-sepolia": {
    chainId: 84532,
    // Official Circle Native USDC on Base Sepolia Testnet
    usdcTokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    defaultTreasuryContract: "0xA2AC1ea000000000000000000000000000084532",
    defaultDistributorContract: "0xDe910D1570000000000000000000000000084532",
  },
};

/**
 * Exact 4-byte Keccak-256 function selectors compiled from Solidity 0.8.24
 * (`contracts/A2AClearEscrow.sol` & `contracts/NodePayoutDistributor.sol`).
 */
export const SOLIDITY_SELECTORS = {
  ERC20_TRANSFER: "0xa9059cbb", // transfer(address,uint256)
  SETTLE_DIRECT_USDC: "0x9c758d40", // settleDirectUsdc(bytes32,address,address,uint256)
  MARK_NODE_SLASHED: "0x921259ba", // markNodeSlashed(address,bytes32,string)
  BATCH_ACCRUE_REWARDS: "0x85bdd82f", // batchAccrueRewards(address[],uint256[],bytes32)
  CLAIM_REWARDS: "0x372500ab", // claimRewards()
} as const;

/**
 * Exact 32-byte Keccak-256 event topic0 hashes compiled from Solidity 0.8.24 ABIs.
 */
export const SOLIDITY_EVENT_TOPICS = {
  ERC20_TRANSFER: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
  DIRECT_USDC_SETTLED: "0xa8780545da275171055dac6d033f4a8f505480c51db86474d6e86464cfe3c5c3",
  USDC_ESCROW_SETTLED: "0x69dc012d6be0244026f8a5b06b33eb70639dca28ae6af57b2dcc7b73a3af90d2",
  NODE_SLASHED_ONCHAIN: "0xa1ac0311feb6c2a7dce56407fc09fa433b40251bbe3d5d20d9d44a90fd9fd6a3",
  OPERATOR_PAYOUT_CLAIMED: "0xc62e2150c1f9d8f03a430d28987974b794c0a450347a9e4f617df1246b9f846a",
  BATCH_REWARDS_ACCRUED: "0x7f9e0e40464f1e3845340236c27338ac01082ebd219b86433ea35c80a2be8113",
} as const;

export const EVM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

function padAddress32(addr: string): string {
  return addr.slice(2).toLowerCase().padStart(64, "0");
}

function padUint256(val: number | bigint): string {
  return BigInt(val).toString(16).padStart(64, "0");
}

function padBytes32(hex32: string): string {
  const clean = hex32.replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error(`Expected 32-byte hex string, received: ${hex32}`);
  }
  return clean;
}

/**
 * Deterministically derives a canonical 20-byte EVM settlement wallet from a DePIN
 * node's 32-byte Ed25519 public key so every node DID has a verifiable payout address.
 */
export function deriveEd25519PayoutWallet(publicKeyHex: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) {
    throw new Error("Ed25519 publicKeyHex must be 64 hex characters.");
  }
  const digest = sha256Hex(`nexus:depin:ed25519-evm-wallet:v1:${publicKeyHex.toLowerCase()}`);
  return `0x${digest.slice(24)}`;
}

/**
 * Encodes standard ERC-20 `transfer(address to, uint256 value)` calldata (`0xa9059cbb`).
 */
export function encodeErc20TransferCalldata(toAddress: string, amountMicroUsdc: number): string {
  if (!EVM_ADDRESS_REGEX.test(toAddress)) {
    throw new Error(`Invalid EVM recipient address: ${toAddress}`);
  }
  if (!Number.isInteger(amountMicroUsdc) || amountMicroUsdc <= 0) {
    throw new Error(`Invalid micro-USDC transfer amount: ${amountMicroUsdc}`);
  }
  return `${SOLIDITY_SELECTORS.ERC20_TRANSFER}${padAddress32(toAddress)}${padUint256(amountMicroUsdc)}`;
}

/**
 * Encodes exact `A2AClearEscrow.settleDirectUsdc(bytes32,address,address,uint256)` calldata (`0x9c758d40`).
 */
export function encodeSettleDirectUsdcCalldata(params: {
  settlementKeyHex: string;
  buyerAddress: string;
  nodeOperatorAddress: string;
  grossAmountMicroUsdc: number;
}): string {
  if (!EVM_ADDRESS_REGEX.test(params.buyerAddress) || !EVM_ADDRESS_REGEX.test(params.nodeOperatorAddress)) {
    throw new Error("Invalid buyer or nodeOperator EVM address.");
  }
  if (!Number.isInteger(params.grossAmountMicroUsdc) || params.grossAmountMicroUsdc <= 0) {
    throw new Error(`Invalid grossAmountMicroUsdc: ${params.grossAmountMicroUsdc}`);
  }
  return (
    `${SOLIDITY_SELECTORS.SETTLE_DIRECT_USDC}` +
    `${padBytes32(params.settlementKeyHex)}` +
    `${padAddress32(params.buyerAddress)}` +
    `${padAddress32(params.nodeOperatorAddress)}` +
    `${padUint256(params.grossAmountMicroUsdc)}`
  );
}

export function encodeClaimRewardsCalldata(): string {
  return SOLIDITY_SELECTORS.CLAIM_REWARDS;
}

export interface SimulatedSolidityEvent {
  eventName: "DirectUsdcSettled" | "OperatorPayoutClaimed" | "Transfer" | "NodeSlashedOnChain";
  contractAddress: string;
  topic0: string;
  topics: string[];
  args: Record<string, string | number>;
}

export interface UsdcFeeSplit {
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netOperatorMicroUsdc: number;
}

export interface UsdcPayoutTransferRequest {
  idempotencyKey: string;
  nodeDid: string;
  recipientWallet: string;
  ed25519DerivedWallet: string;
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netOperatorMicroUsdc: number;
  reason: "EXECUTION_SUCCESS" | "UPTIME_HEARTBEAT" | "MANUAL_CLAIM";
  referenceId?: string;
}

export interface UsdcPayoutReceipt {
  payoutId: string;
  idempotencyKey: string;
  settlementKey: string;
  status: "SETTLED_MOCK" | "SUBMITTED_ONCHAIN";
  chain: SupportedUsdcChain;
  chainId: number;
  usdcTokenAddress: string;
  treasuryContractAddress: string;
  distributorContractAddress: string;
  treasuryFeeBps: number;
  nodeDid: string;
  recipientWallet: string;
  ed25519DerivedWallet: string;
  grossAmountMicroUsdc: number;
  treasuryFeeMicroUsdc: number;
  netOperatorMicroUsdc: number;
  erc20TransferCalldata: string;
  escrowCalldata: string;
  emittedEvents: SimulatedSolidityEvent[];
  simulatedBlockNumber: number;
  txHash: string;
  settledAt: string;
}

export interface UsdcTreasuryLedgerSummary {
  chain: SupportedUsdcChain;
  chainId: number;
  usdcTokenAddress: string;
  treasuryContractAddress: string;
  distributorContractAddress: string;
  treasuryFeeBps: number;
  totalSettledNetMicroUsdc: number;
  totalSettledTreasuryFeeMicroUsdc: number;
  totalTransfers: number;
}

/**
 * Contract interface connecting `nexus-router`'s DePIN reward engine to the
 * on-chain `A2AClearEscrow.sol` & `NodePayoutDistributor.sol` USDC contracts.
 */
export interface IA2AClearUsdcTreasury {
  readonly chain: SupportedUsdcChain;
  readonly chainId: number;
  readonly usdcTokenAddress: string;
  readonly treasuryContractAddress: string;
  readonly distributorContractAddress: string;
  readonly treasuryFeeBps: number;
  computeFeeSplit(grossAmountMicroUsdc: number): UsdcFeeSplit;
  transferMicroUsdc(request: UsdcPayoutTransferRequest): Promise<UsdcPayoutReceipt>;
  getSettledReceipt(idempotencyKey: string): UsdcPayoutReceipt | null;
  getTreasuryLedgerSummary(): UsdcTreasuryLedgerSummary;
}

export interface A2AClearUsdcTreasuryOptions {
  chain?: SupportedUsdcChain;
  treasuryContractAddress?: string;
  distributorContractAddress?: string;
  treasuryFeeBps?: number;
  /**
   * Optional live on-chain relayer/signer hook for Base / Arbitrum mainnet broadcasting.
   * When omitted, simulates exact `A2AClearEscrow.sol` & `NodePayoutDistributor.sol`
   * ABI calldata and EVM event log emissions locally.
   */
  onChainExecutor?: (params: {
    chain: SupportedUsdcChain;
    chainId: number;
    usdcTokenAddress: string;
    treasuryContractAddress: string;
    distributorContractAddress: string;
    recipientWallet: string;
    netOperatorMicroUsdc: number;
    treasuryFeeMicroUsdc: number;
    erc20TransferCalldata: string;
    escrowCalldata: string;
    idempotencyKey: string;
  }) => Promise<{ txHash: string; blockNumber?: number }>;
}

/**
 * Production adapter mirroring `A2AClearEscrow.sol` (`TREASURY_FEE_BPS = 50`) and
 * `NodePayoutDistributor.sol` ABI calldata + Solidity event emissions.
 */
export class A2AClearUsdcTreasuryAdapter implements IA2AClearUsdcTreasury {
  readonly chain: SupportedUsdcChain;
  readonly chainId: number;
  readonly usdcTokenAddress: string;
  readonly treasuryContractAddress: string;
  readonly distributorContractAddress: string;
  readonly treasuryFeeBps: number;

  private readonly onChainExecutor?: A2AClearUsdcTreasuryOptions["onChainExecutor"];
  private readonly receiptsByKey = new Map<string, UsdcPayoutReceipt>();
  private readonly lifetimeClaimedByWallet = new Map<string, number>();
  private totalSettledNetMicroUsdc = 0;
  private totalSettledTreasuryFeeMicroUsdc = 0;
  private simulatedBlockCursor = 24_800_000;

  constructor(options?: A2AClearUsdcTreasuryOptions) {
    this.chain = options?.chain ?? "base-mainnet";
    const cfg = USDC_CHAIN_CONFIG[this.chain];
    this.chainId = cfg.chainId;
    this.usdcTokenAddress = cfg.usdcTokenAddress;
    this.treasuryContractAddress = options?.treasuryContractAddress ?? cfg.defaultTreasuryContract;
    this.distributorContractAddress = options?.distributorContractAddress ?? cfg.defaultDistributorContract;
    this.treasuryFeeBps = options?.treasuryFeeBps ?? 50; // 0.50% matching A2AClearEscrow.sol
    this.onChainExecutor = options?.onChainExecutor;

    if (!EVM_ADDRESS_REGEX.test(this.treasuryContractAddress)) {
      throw new Error(`Invalid treasuryContractAddress: ${this.treasuryContractAddress}`);
    }
    if (!EVM_ADDRESS_REGEX.test(this.distributorContractAddress)) {
      throw new Error(`Invalid distributorContractAddress: ${this.distributorContractAddress}`);
    }
    if (this.treasuryFeeBps < 0 || this.treasuryFeeBps > 2000) {
      throw new Error(`treasuryFeeBps out of bounds (0..2000): ${this.treasuryFeeBps}`);
    }
  }

  /**
   * Mirrors `A2AClearEscrow.sol`:
   *   treasuryFee = (grossAmount * TREASURY_FEE_BPS) / 10_000
   *   netOperator = grossAmount - treasuryFee
   */
  computeFeeSplit(grossAmountMicroUsdc: number): UsdcFeeSplit {
    const gross = Math.floor(grossAmountMicroUsdc);
    if (!Number.isFinite(gross) || gross <= 0) {
      throw new Error(`grossAmountMicroUsdc must be a positive integer, received: ${grossAmountMicroUsdc}`);
    }
    const treasuryFeeMicroUsdc = Math.floor((gross * this.treasuryFeeBps) / 10_000);
    const netOperatorMicroUsdc = gross - treasuryFeeMicroUsdc;
    return {
      grossAmountMicroUsdc: gross,
      treasuryFeeMicroUsdc,
      netOperatorMicroUsdc,
    };
  }

  async transferMicroUsdc(request: UsdcPayoutTransferRequest): Promise<UsdcPayoutReceipt> {
    const existing = this.receiptsByKey.get(request.idempotencyKey);
    if (existing) {
      return existing;
    }

    if (!EVM_ADDRESS_REGEX.test(request.recipientWallet)) {
      throw new Error(`Invalid recipientWallet EVM address: ${request.recipientWallet}`);
    }
    if (!Number.isInteger(request.netOperatorMicroUsdc) || request.netOperatorMicroUsdc <= 0) {
      throw new Error(`netOperatorMicroUsdc must be a positive integer, received: ${request.netOperatorMicroUsdc}`);
    }

    const settlementKey = `0x${sha256Hex(`a2aclear:settlement:${this.chainId}:${request.idempotencyKey}`)}`;
    const erc20TransferCalldata = encodeErc20TransferCalldata(
      request.recipientWallet,
      request.netOperatorMicroUsdc
    );
    const escrowCalldata =
      request.reason === "MANUAL_CLAIM"
        ? encodeClaimRewardsCalldata()
        : encodeSettleDirectUsdcCalldata({
            settlementKeyHex: settlementKey,
            buyerAddress: this.treasuryContractAddress,
            nodeOperatorAddress: request.recipientWallet,
            grossAmountMicroUsdc: request.grossAmountMicroUsdc,
          });

    const walletKey = request.recipientWallet.toLowerCase();
    const nextLifetimeClaimed = (this.lifetimeClaimedByWallet.get(walletKey) ?? 0) + request.netOperatorMicroUsdc;

    // Build exact EVM event log mirrors matching compiled Solidity 0.8.24 ABIs
    const emittedEvents: SimulatedSolidityEvent[] = [];
    if (request.reason === "MANUAL_CLAIM") {
      emittedEvents.push(
        {
          eventName: "OperatorPayoutClaimed",
          contractAddress: this.distributorContractAddress,
          topic0: SOLIDITY_EVENT_TOPICS.OPERATOR_PAYOUT_CLAIMED,
          topics: [SOLIDITY_EVENT_TOPICS.OPERATOR_PAYOUT_CLAIMED, `0x${padAddress32(request.recipientWallet)}`],
          args: {
            operatorWallet: request.recipientWallet,
            amountMicroUsdc: request.netOperatorMicroUsdc,
            lifetimeClaimedMicroUsdc: nextLifetimeClaimed,
          },
        },
        {
          eventName: "Transfer",
          contractAddress: this.usdcTokenAddress,
          topic0: SOLIDITY_EVENT_TOPICS.ERC20_TRANSFER,
          topics: [
            SOLIDITY_EVENT_TOPICS.ERC20_TRANSFER,
            `0x${padAddress32(this.distributorContractAddress)}`,
            `0x${padAddress32(request.recipientWallet)}`,
          ],
          args: {
            from: this.distributorContractAddress,
            to: request.recipientWallet,
            value: request.netOperatorMicroUsdc,
          },
        }
      );
    } else {
      emittedEvents.push(
        {
          eventName: "DirectUsdcSettled",
          contractAddress: this.treasuryContractAddress,
          topic0: SOLIDITY_EVENT_TOPICS.DIRECT_USDC_SETTLED,
          topics: [
            SOLIDITY_EVENT_TOPICS.DIRECT_USDC_SETTLED,
            settlementKey,
            `0x${padAddress32(this.treasuryContractAddress)}`,
            `0x${padAddress32(request.recipientWallet)}`,
          ],
          args: {
            settlementKey,
            buyer: this.treasuryContractAddress,
            nodeOperator: request.recipientWallet,
            operatorPayoutMicroUsdc: request.netOperatorMicroUsdc,
            treasuryFeeMicroUsdc: request.treasuryFeeMicroUsdc,
          },
        },
        {
          eventName: "Transfer",
          contractAddress: this.usdcTokenAddress,
          topic0: SOLIDITY_EVENT_TOPICS.ERC20_TRANSFER,
          topics: [
            SOLIDITY_EVENT_TOPICS.ERC20_TRANSFER,
            `0x${padAddress32(this.treasuryContractAddress)}`,
            `0x${padAddress32(request.recipientWallet)}`,
          ],
          args: {
            from: this.treasuryContractAddress,
            to: request.recipientWallet,
            value: request.netOperatorMicroUsdc,
          },
        }
      );
    }

    let txHash: string;
    let status: UsdcPayoutReceipt["status"];
    let simulatedBlockNumber: number;

    if (this.onChainExecutor) {
      const submitted = await this.onChainExecutor({
        chain: this.chain,
        chainId: this.chainId,
        usdcTokenAddress: this.usdcTokenAddress,
        treasuryContractAddress: this.treasuryContractAddress,
        distributorContractAddress: this.distributorContractAddress,
        recipientWallet: request.recipientWallet,
        netOperatorMicroUsdc: request.netOperatorMicroUsdc,
        treasuryFeeMicroUsdc: request.treasuryFeeMicroUsdc,
        erc20TransferCalldata,
        escrowCalldata,
        idempotencyKey: request.idempotencyKey,
      });
      txHash = submitted.txHash;
      status = "SUBMITTED_ONCHAIN";
      simulatedBlockNumber = submitted.blockNumber ?? ++this.simulatedBlockCursor;
    } else {
      txHash = `0x${sha256Hex(
        `a2aclear:usdc:sim:${this.chainId}:${settlementKey}:${escrowCalldata}:${erc20TransferCalldata}`
      )}`;
      status = "SETTLED_MOCK";
      simulatedBlockNumber = ++this.simulatedBlockCursor;
    }

    const receipt: UsdcPayoutReceipt = {
      payoutId: `usdc_${crypto.randomBytes(6).toString("hex")}`,
      idempotencyKey: request.idempotencyKey,
      settlementKey,
      status,
      chain: this.chain,
      chainId: this.chainId,
      usdcTokenAddress: this.usdcTokenAddress,
      treasuryContractAddress: this.treasuryContractAddress,
      distributorContractAddress: this.distributorContractAddress,
      treasuryFeeBps: this.treasuryFeeBps,
      nodeDid: request.nodeDid,
      recipientWallet: request.recipientWallet,
      ed25519DerivedWallet: request.ed25519DerivedWallet,
      grossAmountMicroUsdc: request.grossAmountMicroUsdc,
      treasuryFeeMicroUsdc: request.treasuryFeeMicroUsdc,
      netOperatorMicroUsdc: request.netOperatorMicroUsdc,
      erc20TransferCalldata,
      escrowCalldata,
      emittedEvents,
      simulatedBlockNumber,
      txHash,
      settledAt: new Date().toISOString(),
    };

    this.receiptsByKey.set(request.idempotencyKey, receipt);
    this.lifetimeClaimedByWallet.set(walletKey, nextLifetimeClaimed);
    this.totalSettledNetMicroUsdc += receipt.netOperatorMicroUsdc;
    this.totalSettledTreasuryFeeMicroUsdc += receipt.treasuryFeeMicroUsdc;
    return receipt;
  }

  getSettledReceipt(idempotencyKey: string): UsdcPayoutReceipt | null {
    return this.receiptsByKey.get(idempotencyKey) ?? null;
  }

  getTreasuryLedgerSummary(): UsdcTreasuryLedgerSummary {
    return {
      chain: this.chain,
      chainId: this.chainId,
      usdcTokenAddress: this.usdcTokenAddress,
      treasuryContractAddress: this.treasuryContractAddress,
      distributorContractAddress: this.distributorContractAddress,
      treasuryFeeBps: this.treasuryFeeBps,
      totalSettledNetMicroUsdc: this.totalSettledNetMicroUsdc,
      totalSettledTreasuryFeeMicroUsdc: this.totalSettledTreasuryFeeMicroUsdc,
      totalTransfers: this.receiptsByKey.size,
    };
  }
}
