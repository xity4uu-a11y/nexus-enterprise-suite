import { expect } from "chai";
import { ethers } from "hardhat";

describe("DePIN Phase 3: A2AClearEscrow USDC Payouts & NodePayoutDistributor", function () {
  const PA: [bigint, bigint] = [1n, 2n];
  const PB: [[bigint, bigint], [bigint, bigint]] = [
    [3n, 4n],
    [5n, 6n],
  ];
  const PC: [bigint, bigint] = [7n, 8n];

  function buildPubSignals(escrowIdField: bigint, taskSpecHash: bigint, sellerCommitment: bigint): bigint[] {
    return [
      1n, // [0] verified == 1
      escrowIdField,
      taskSpecHash,
      100_000_000n, // [3] maxPriceMicroUsd
      1_900_000_000n, // [4] slaDeadlineEpoch
      80n, // [5] minQualityScore
      sellerCommitment,
      999_888_777n, // [7] outputCommitment
    ];
  }

  async function deployFixture() {
    const [deployer, routerAuthority, treasury, buyer, nodeOp1, nodeOp2, nodeOp3, maliciousNode] =
      await ethers.getSigners();

    const MockUSDC = await ethers.getContractFactory("MockUSDC");
    const usdc = await MockUSDC.deploy();
    await usdc.waitForDeployment();

    const MockVerifier = await ethers.getContractFactory("MockVerifier");
    const verifier = await MockVerifier.deploy();
    await verifier.waitForDeployment();

    const A2AClearEscrow = await ethers.getContractFactory("A2AClearEscrow");
    const escrow = await A2AClearEscrow.deploy(
      await verifier.getAddress(),
      treasury.address,
      await usdc.getAddress(),
      routerAuthority.address
    );
    await escrow.waitForDeployment();

    const NodePayoutDistributor = await ethers.getContractFactory("NodePayoutDistributor");
    const distributor = await NodePayoutDistributor.deploy(
      await usdc.getAddress(),
      treasury.address,
      routerAuthority.address
    );
    await distributor.waitForDeployment();

    return {
      deployer,
      routerAuthority,
      treasury,
      buyer,
      nodeOp1,
      nodeOp2,
      nodeOp3,
      maliciousNode,
      usdc,
      verifier,
      escrow,
      distributor,
    };
  }

  it("1. Happy Path (Pre-Funded Escrow): settles 100.000000 USDC with exact 99.5% Operator / 0.5% Treasury split", async function () {
    const { buyer, nodeOp1, treasury, usdc, escrow } = await deployFixture();

    // Verify canonical Base Mainnet Circle USDC constant is pinned accurately
    expect(await escrow.BASE_MAINNET_USDC()).to.equal("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
    expect(await escrow.TREASURY_FEE_BPS()).to.equal(50n);

    const grossMicroUsdc = 100_000_000n; // $100.000000 USDC (6 decimals)
    const expectedTreasuryFee = 500_000n; // $0.500000 USDC (0.50%)
    const expectedOperatorPayout = 99_500_000n; // $99.500000 USDC (99.50%)

    await usdc.mint(buyer.address, grossMicroUsdc);
    await usdc.connect(buyer).approve(await escrow.getAddress(), grossMicroUsdc);

    const escrowKey = ethers.id("depin-escrow-happy-01");
    const escrowIdField = 1001n;
    const taskSpecHash = 2002n;
    const sellerCommitment = 3003n;
    const slaDeadline = BigInt(Math.floor(Date.now() / 1000) + 3600);

    await expect(
      escrow
        .connect(buyer)
        .fundUsdcEscrow(
          escrowKey,
          nodeOp1.address,
          grossMicroUsdc,
          escrowIdField,
          taskSpecHash,
          sellerCommitment,
          slaDeadline
        )
    )
      .to.emit(escrow, "UsdcEscrowFunded")
      .withArgs(escrowKey, buyer.address, nodeOp1.address, grossMicroUsdc);

    expect(await usdc.balanceOf(await escrow.getAddress())).to.equal(grossMicroUsdc);

    const signals = buildPubSignals(escrowIdField, taskSpecHash, sellerCommitment);
    const tx = await escrow.settleUsdcEscrow(
      escrowKey,
      PA,
      PB,
      PC,
      signals as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
    );

    await expect(tx).to.emit(escrow, "UsdcEscrowSettled");
    expect(await usdc.balanceOf(nodeOp1.address)).to.equal(expectedOperatorPayout);
    expect(await usdc.balanceOf(treasury.address)).to.equal(expectedTreasuryFee);
    expect(await usdc.balanceOf(await escrow.getAddress())).to.equal(0n);
    expect(await escrow.totalVolumeMicroUsdc()).to.equal(grossMicroUsdc);
    expect(await escrow.totalTreasuryFeesMicroUsdc()).to.equal(expectedTreasuryFee);
  });

  it("2. Happy Path (Direct DePIN Micro-Payout): splits 2,000 micro-USDC -> 1,990 Operator / 10 Treasury", async function () {
    const { routerAuthority, buyer, nodeOp1, treasury, usdc, escrow } = await deployFixture();

    const grossMicroUsdc = 2_000n; // $0.002000 per browse execution
    await usdc.mint(buyer.address, grossMicroUsdc);
    await usdc.connect(buyer).approve(await escrow.getAddress(), grossMicroUsdc);

    const key = ethers.id("depin-direct-exec-01");
    await expect(
      escrow.connect(routerAuthority).settleDirectUsdc(key, buyer.address, nodeOp1.address, grossMicroUsdc)
    )
      .to.emit(escrow, "DirectUsdcSettled")
      .withArgs(key, buyer.address, nodeOp1.address, 1_990n, 10n);

    expect(await usdc.balanceOf(nodeOp1.address)).to.equal(1_990n);
    expect(await usdc.balanceOf(treasury.address)).to.equal(10n);

    // Replay of same settlementKey MUST revert
    await expect(
      escrow.connect(routerAuthority).settleDirectUsdc(key, buyer.address, nodeOp1.address, grossMicroUsdc)
    ).to.be.revertedWithCustomError(escrow, "SettlementAlreadyExecuted");
  });

  it("3. Edge Case (Insufficient USDC Balance): reverts on underfunded buyer AND underfunded escrow", async function () {
    const { buyer, nodeOp1, usdc, escrow } = await deployFixture();

    // Case A: Buyer tries to fund 50 USDC while holding only 10 USDC
    await usdc.mint(buyer.address, 10_000_000n);
    await usdc.connect(buyer).approve(await escrow.getAddress(), 50_000_000n);

    const k1 = ethers.id("depin-insufficient-buyer");
    await expect(
      escrow
        .connect(buyer)
        .fundUsdcEscrow(k1, nodeOp1.address, 50_000_000n, 11n, 22n, 33n, BigInt(Math.floor(Date.now() / 1000) + 3600))
    )
      .to.be.revertedWithCustomError(escrow, "InsufficientUsdcBalance")
      .withArgs(10_000_000n, 50_000_000n);

    // Case B: Funded escrow somehow loses backing balance before settlement -> settles reverts InsufficientUsdcBalance
    const k2 = ethers.id("depin-insufficient-escrow");
    await escrow
      .connect(buyer)
      .fundUsdcEscrow(k2, nodeOp1.address, 10_000_000n, 12n, 23n, 34n, BigInt(Math.floor(Date.now() / 1000) + 3600));
    await usdc.burnFromForTest(await escrow.getAddress(), 4_000_000n); // escrow now holds only 6 USDC

    const signals = buildPubSignals(12n, 23n, 34n);
    await expect(
      escrow.settleUsdcEscrow(
        k2,
        PA,
        PB,
        PC,
        signals as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
      )
    )
      .to.be.revertedWithCustomError(escrow, "InsufficientUsdcBalance")
      .withArgs(6_000_000n, 10_000_000n);
  });

  it("4. Edge Case (Slashed Node): blocks settlement with custom error NodeSlashed() & unlocks immediate buyer refund", async function () {
    const { routerAuthority, buyer, maliciousNode, usdc, escrow } = await deployFixture();

    const amount = 25_000_000n; // $25 USDC
    await usdc.mint(buyer.address, amount);
    await usdc.connect(buyer).approve(await escrow.getAddress(), amount);

    const escrowKey = ethers.id("depin-slashed-escrow");
    const slaDeadline = BigInt(Math.floor(Date.now() / 1000) + 7200);
    await escrow
      .connect(buyer)
      .fundUsdcEscrow(escrowKey, maliciousNode.address, amount, 41n, 42n, 43n, slaDeadline);

    // Router slashes the malicious Byzantine node on-chain
    const slashId = ethers.id("slsh_byzantine_dom_forgery");
    await expect(
      escrow
        .connect(routerAuthority)
        .markNodeSlashed(maliciousNode.address, slashId, "Byzantine DOM forgery in 3-node consensus")
    )
      .to.emit(escrow, "NodeSlashedOnChain")
      .withArgs(maliciousNode.address, slashId, "Byzantine DOM forgery in 3-node consensus");

    // Attempted settlement by slashed node MUST revert with custom error NodeSlashed(maliciousNode)
    const signals = buildPubSignals(41n, 42n, 43n);
    await expect(
      escrow.settleUsdcEscrow(
        escrowKey,
        PA,
        PB,
        PC,
        signals as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
      )
    )
      .to.be.revertedWithCustomError(escrow, "NodeSlashed")
      .withArgs(maliciousNode.address);

    // Buyer can immediately reclaim full 25 USDC even before SLA deadline!
    await expect(escrow.connect(buyer).refundExpiredUsdcEscrow(escrowKey))
      .to.emit(escrow, "UsdcEscrowRefunded")
      .withArgs(escrowKey, buyer.address, amount);
    expect(await usdc.balanceOf(buyer.address)).to.equal(amount);
  });

  it("5. Edge Case (Reentrancy Attack): blocks malicious ERC-20 callback re-entry with ReentrancyBlocked()", async function () {
    const [deployer, routerAuthority, treasury, buyer, nodeOp1] = await ethers.getSigners();
    void deployer;

    const ReentrantUsdc = await ethers.getContractFactory("ReentrantUsdcAttacker");
    const evilUsdc = await ReentrantUsdc.deploy();
    await evilUsdc.waitForDeployment();

    const MockVerifier = await ethers.getContractFactory("MockVerifier");
    const verifier = await MockVerifier.deploy();
    await verifier.waitForDeployment();

    const A2AClearEscrow = await ethers.getContractFactory("A2AClearEscrow");
    const escrow = await A2AClearEscrow.deploy(
      await verifier.getAddress(),
      treasury.address,
      await evilUsdc.getAddress(),
      routerAuthority.address
    );
    await escrow.waitForDeployment();

    const amount = 10_000_000n;
    await evilUsdc.mint(buyer.address, amount * 2n);
    await evilUsdc.connect(buyer).approve(await escrow.getAddress(), amount * 2n);

    // Sub-test A: Uncaught reentrancy completely reverts the entire attack transaction; 0 USDC drained!
    const k1 = ethers.id("reentrancy-revert-test");
    const sig1 = buildPubSignals(71n, 72n, 73n);
    await escrow
      .connect(buyer)
      .fundUsdcEscrow(k1, nodeOp1.address, amount, 71n, 72n, 73n, BigInt(Math.floor(Date.now() / 1000) + 3600));

    await evilUsdc.armEscrowReentrancy(
      await escrow.getAddress(),
      k1,
      sig1 as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint],
      false
    );

    await expect(
      escrow.settleUsdcEscrow(
        k1,
        PA,
        PB,
        PC,
        sig1 as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
      )
    ).to.be.revertedWithCustomError(escrow, "TransferFailed");
    expect(await evilUsdc.balanceOf(nodeOp1.address)).to.equal(0n);

    // Sub-test B: Diagnostic catch proves the exact inner revert selector is `ReentrancyBlocked()`!
    await evilUsdc.armEscrowReentrancy(
      await escrow.getAddress(),
      k1,
      sig1 as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint],
      true
    );
    await escrow.settleUsdcEscrow(
      k1,
      PA,
      PB,
      PC,
      sig1 as [bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint]
    );
    expect(await evilUsdc.reentrancyTriggered()).to.equal(true);
    const reentrancySelector = escrow.interface.getError("ReentrancyBlocked")!.selector;
    expect(await evilUsdc.lastRevertData()).to.equal(reentrancySelector);
    // Only single legitimate 99.5% payout happened, never double-paid!
    expect(await evilUsdc.balanceOf(nodeOp1.address)).to.equal(9_950_000n);
  });

  it("6. NodePayoutDistributor: gas-efficient multi-node batch accrual, operator claims, slashing forfeiture & reentrancy guard", async function () {
    const { routerAuthority, treasury, buyer, nodeOp1, nodeOp2, nodeOp3, maliciousNode, usdc, distributor } =
      await deployFixture();

    // Fund distributor vault with 100 USDC
    await usdc.mint(buyer.address, 100_000_000n);
    await usdc.connect(buyer).approve(await distributor.getAddress(), 100_000_000n);
    await distributor.connect(buyer).depositVault(100_000_000n);

    // Batch-accrue rewards for 4 DePIN nodes in ONE tx (gross = 20,000 + 10,000 + 4,000 + 6,000 = 40,000 micro-USDC)
    const batchId = ethers.id("depin-epoch-batch-001");
    const operators = [nodeOp1.address, nodeOp2.address, nodeOp3.address, maliciousNode.address];
    const amounts = [20_000n, 10_000n, 4_000n, 6_000n];

    // Expected 0.50% fees: 100 + 50 + 20 + 30 = 200 micro-USDC in ONE treasury transfer!
    // Expected 99.50% net: 19,900 + 9,950 + 3,980 + 5,970 = 39,800 micro-USDC claimable!
    await expect(distributor.connect(routerAuthority).batchAccrueRewards(operators, amounts, batchId))
      .to.emit(distributor, "BatchRewardsAccrued")
      .withArgs(batchId, 4n, 39_800n, 200n);

    expect(await usdc.balanceOf(treasury.address)).to.equal(200n);
    expect(await distributor.claimableMicroUsdc(nodeOp1.address)).to.equal(19_900n);
    expect(await distributor.claimableMicroUsdc(maliciousNode.address)).to.equal(5_970n);

    // Duplicate batchId MUST revert
    await expect(
      distributor.connect(routerAuthority).batchAccrueRewards(operators, amounts, batchId)
    ).to.be.revertedWithCustomError(distributor, "BatchAlreadyProcessed");

    // Honest nodeOp1 claims directly via pull claimRewards()
    await expect(distributor.connect(nodeOp1).claimRewards())
      .to.emit(distributor, "OperatorPayoutClaimed")
      .withArgs(nodeOp1.address, 19_900n, 19_900n);
    expect(await usdc.balanceOf(nodeOp1.address)).to.equal(19_900n);
    expect(await distributor.claimableMicroUsdc(nodeOp1.address)).to.equal(0n);

    // Double claim by nodeOp1 reverts NothingToClaim
    await expect(distributor.connect(nodeOp1).claimRewards()).to.be.revertedWithCustomError(
      distributor,
      "NothingToClaim"
    );

    // Router slashes maliciousNode -> 5,970 unclaimed micro-USDC forfeited directly to Treasury!
    const slashId = ethers.id("slsh_distributor_01");
    await expect(distributor.connect(routerAuthority).slashOperator(maliciousNode.address, slashId))
      .to.emit(distributor, "SlashedRewardsForfeited")
      .withArgs(maliciousNode.address, slashId, 5_970n);

    expect(await usdc.balanceOf(treasury.address)).to.equal(200n + 5_970n);
    await expect(distributor.connect(maliciousNode).claimRewards())
      .to.be.revertedWithCustomError(distributor, "NodeSlashed")
      .withArgs(maliciousNode.address);

    // Relayer batch-distributes payouts for remaining honest nodes (nodeOp2 + nodeOp3)
    await distributor.connect(routerAuthority).batchDistributePayouts([nodeOp2.address, nodeOp3.address]);
    expect(await usdc.balanceOf(nodeOp2.address)).to.equal(9_950n);
    expect(await usdc.balanceOf(nodeOp3.address)).to.equal(3_980n);

    // Also verify NodePayoutDistributor blocks reentrancy with ReentrancyBlocked()
    const ReentrantUsdc = await ethers.getContractFactory("ReentrantUsdcAttacker");
    const evilUsdc = await ReentrantUsdc.deploy();
    const NodePayoutDistributor = await ethers.getContractFactory("NodePayoutDistributor");
    const evilDist = await NodePayoutDistributor.deploy(
      await evilUsdc.getAddress(),
      treasury.address,
      routerAuthority.address
    );
    await evilUsdc.mint(await evilDist.getAddress(), 100_000n);
    await evilDist.connect(routerAuthority).batchAccrueRewards([nodeOp1.address], [10_000n], ethers.id("reent-batch"));
    await evilUsdc.armDistributorReentrancy(await evilDist.getAddress(), true);
    await evilDist.connect(nodeOp1).claimRewards();
    expect(await evilUsdc.lastRevertData()).to.equal(evilDist.interface.getError("ReentrancyBlocked")!.selector);
    expect(await evilUsdc.balanceOf(nodeOp1.address)).to.equal(9_950n);
  });
});
