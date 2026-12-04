// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IA2AVerifier {
    function verifyTransaction(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) external returns (bytes32 txNullifier);
}

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title A2AClearEscrow — Programmable 0.50% (50 bps) Treasury Fee Settlement Escrow (ETH + Native Circle USDC)
 * @notice Bridges Nexus Link DePIN off-chain router economics with on-chain atomic USDC settlements:
 *         - 99.50% to the Node Operator's Ed25519-derived / bound EVM wallet
 *         - 0.50% (50 bps) automatically routed to the A2A Clear Treasury Wallet
 *         - On-chain Slashing Registry (`NodeSlashed`) synchronized with `nexus-router`
 *         - Strict Checks-Effects-Interactions (CEI) pattern and `nonReentrant` mutex guard
 */
contract A2AClearEscrow {
    uint256 public constant TREASURY_FEE_BPS = 50; // 0.50%
    uint256 public constant BPS_DENOMINATOR = 10_000;

    // Canonical Circle Native USDC ERC-20 Addresses (6 decimals)
    address public constant BASE_MAINNET_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address public constant ARBITRUM_ONE_USDC = 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
    address public constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    enum EscrowStatus {
        NONE,
        FUNDED,
        SETTLED,
        REFUNDED
    }

    struct Escrow {
        address buyer;
        address seller;
        uint256 amountWei;
        uint256 escrowIdField;
        uint256 taskSpecHash;
        uint256 sellerCommitment;
        uint64 slaDeadline;
        EscrowStatus status;
        bytes32 verifiedNullifier;
    }

    struct UsdcEscrow {
        address buyer;
        address nodeOperator;
        uint256 amountMicroUsdc;
        uint256 escrowIdField;
        uint256 taskSpecHash;
        uint256 sellerCommitment;
        uint64 slaDeadline;
        EscrowStatus status;
        bytes32 verifiedNullifier;
    }

    IA2AVerifier public immutable verifier;
    address public immutable treasuryWallet;
    IERC20 public immutable usdcToken;
    address public routerAuthority;
    uint256 private _locked = 1;

    // Native ETH Escrow Storage (preserved for backwards compatibility)
    mapping(bytes32 => Escrow) public escrows;
    uint256 public totalVolumeWei;
    uint256 public totalTreasuryFeesWei;

    // Circle USDC (6-decimal ERC-20) Escrow & Direct Settlement Storage
    mapping(bytes32 => UsdcEscrow) public usdcEscrows;
    mapping(bytes32 => bool) public settledDirectKeys;
    mapping(address => bool) public slashedNodes;
    uint256 public totalVolumeMicroUsdc;
    uint256 public totalTreasuryFeesMicroUsdc;

    // Native ETH Events
    event EscrowFunded(bytes32 indexed escrowKey, address indexed buyer, address indexed seller, uint256 amountWei);
    event EscrowSettled(
        bytes32 indexed escrowKey,
        bytes32 indexed txNullifier,
        uint256 sellerPayoutWei,
        uint256 treasuryFeeWei
    );
    event EscrowRefunded(bytes32 indexed escrowKey, address indexed buyer, uint256 amountWei);

    // Phase 3 USDC DePIN Events
    event UsdcEscrowFunded(
        bytes32 indexed escrowKey,
        address indexed buyer,
        address indexed nodeOperator,
        uint256 amountMicroUsdc
    );
    event UsdcEscrowSettled(
        bytes32 indexed escrowKey,
        bytes32 indexed txNullifier,
        address indexed nodeOperator,
        uint256 operatorPayoutMicroUsdc,
        uint256 treasuryFeeMicroUsdc
    );
    event DirectUsdcSettled(
        bytes32 indexed settlementKey,
        address indexed buyer,
        address indexed nodeOperator,
        uint256 operatorPayoutMicroUsdc,
        uint256 treasuryFeeMicroUsdc
    );
    event UsdcEscrowRefunded(bytes32 indexed escrowKey, address indexed buyer, uint256 amountMicroUsdc);
    event NodeSlashedOnChain(address indexed nodeWallet, bytes32 indexed slashId, string reason);
    event RouterAuthorityUpdated(address indexed oldAuthority, address indexed newAuthority);

    error ReentrancyBlocked();
    error InvalidAddress();
    error InvalidAmount();
    error EscrowAlreadyExists();
    error EscrowNotFunded();
    error ProofEscrowMismatch();
    error SlaNotExpired();
    error TransferFailed();
    error UnauthorizedRouter();
    error NodeSlashed(address nodeWallet);
    error InsufficientUsdcBalance(uint256 available, uint256 required);
    error InsufficientUsdcAllowance(uint256 available, uint256 required);
    error SettlementAlreadyExecuted(bytes32 settlementKey);

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrancyBlocked();
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier onlyRouterAuthority() {
        if (msg.sender != routerAuthority) revert UnauthorizedRouter();
        _;
    }

    constructor(address _verifier, address _treasuryWallet, address _usdcToken, address _routerAuthority) {
        if (
            _verifier == address(0) ||
            _treasuryWallet == address(0) ||
            _usdcToken == address(0) ||
            _routerAuthority == address(0)
        ) {
            revert InvalidAddress();
        }
        verifier = IA2AVerifier(_verifier);
        treasuryWallet = _treasuryWallet;
        usdcToken = IERC20(_usdcToken);
        routerAuthority = _routerAuthority;
    }

    // =========================================================================
    // DePIN Slashing Registry & Authority Management
    // =========================================================================

    function updateRouterAuthority(address newAuthority) external onlyRouterAuthority {
        if (newAuthority == address(0)) revert InvalidAddress();
        address previous = routerAuthority;
        routerAuthority = newAuthority;
        emit RouterAuthorityUpdated(previous, newAuthority);
    }

    /**
     * @notice Permanently flags a Byzantine/malicious node wallet on-chain so any future
     *         USDC escrow funding or settlement reverts with `NodeSlashed(nodeWallet)`.
     */
    function markNodeSlashed(address nodeWallet, bytes32 slashId, string calldata reason) external onlyRouterAuthority {
        if (nodeWallet == address(0)) revert InvalidAddress();
        slashedNodes[nodeWallet] = true;
        emit NodeSlashedOnChain(nodeWallet, slashId, reason);
    }

    // =========================================================================
    // Phase 3: Circle USDC ERC-20 Escrow & Atomic 99.5% / 0.5% Settlement
    // =========================================================================

    /**
     * @notice Pre-funds a Circle USDC escrow locked to a specific DePIN node operator & task spec.
     *         Caller must first `approve(address(this), amountMicroUsdc)` on `usdcToken`.
     */
    function fundUsdcEscrow(
        bytes32 escrowKey,
        address nodeOperator,
        uint256 amountMicroUsdc,
        uint256 escrowIdField,
        uint256 taskSpecHash,
        uint256 sellerCommitment,
        uint64 slaDeadline
    ) external nonReentrant {
        if (nodeOperator == address(0)) revert InvalidAddress();
        if (amountMicroUsdc == 0) revert InvalidAmount();
        if (slashedNodes[nodeOperator]) revert NodeSlashed(nodeOperator);
        if (usdcEscrows[escrowKey].status != EscrowStatus.NONE) revert EscrowAlreadyExists();

        uint256 buyerBal = usdcToken.balanceOf(msg.sender);
        if (buyerBal < amountMicroUsdc) revert InsufficientUsdcBalance(buyerBal, amountMicroUsdc);

        uint256 buyerAllowance = usdcToken.allowance(msg.sender, address(this));
        if (buyerAllowance < amountMicroUsdc) revert InsufficientUsdcAllowance(buyerAllowance, amountMicroUsdc);

        // Effects before interaction (CEI)
        usdcEscrows[escrowKey] = UsdcEscrow({
            buyer: msg.sender,
            nodeOperator: nodeOperator,
            amountMicroUsdc: amountMicroUsdc,
            escrowIdField: escrowIdField,
            taskSpecHash: taskSpecHash,
            sellerCommitment: sellerCommitment,
            slaDeadline: slaDeadline,
            status: EscrowStatus.FUNDED,
            verifiedNullifier: bytes32(0)
        });

        emit UsdcEscrowFunded(escrowKey, msg.sender, nodeOperator, amountMicroUsdc);

        // Interaction: pull USDC into escrow contract
        _safeTransferFrom(usdcToken, msg.sender, address(this), amountMicroUsdc);
    }

    /**
     * @notice Settles a pre-funded USDC escrow atomically upon Groth16 proof verification:
     *         - Blocks slashed nodes (`NodeSlashed`)
     *         - Verifies sufficient escrowed USDC balance (`InsufficientUsdcBalance`)
     *         - Splits 99.50% to `nodeOperator` and 0.50% (`50 bps`) to `treasuryWallet`
     */
    function settleUsdcEscrow(
        bytes32 escrowKey,
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) external nonReentrant {
        UsdcEscrow storage esc = usdcEscrows[escrowKey];
        if (esc.status != EscrowStatus.FUNDED) revert EscrowNotFunded();
        if (slashedNodes[esc.nodeOperator]) revert NodeSlashed(esc.nodeOperator);

        if (
            _pubSignals[1] != esc.escrowIdField ||
            _pubSignals[2] != esc.taskSpecHash ||
            _pubSignals[6] != esc.sellerCommitment
        ) {
            revert ProofEscrowMismatch();
        }

        uint256 amount = esc.amountMicroUsdc;
        uint256 escrowBalance = usdcToken.balanceOf(address(this));
        if (escrowBalance < amount) revert InsufficientUsdcBalance(escrowBalance, amount);

        // Verify Groth16 proof & record replay-proof nullifier on A2AVerifier
        bytes32 txNullifier = verifier.verifyTransaction(_pA, _pB, _pC, _pubSignals);

        // Effects before external ERC-20 transfers (strict CEI)
        uint256 fee = (amount * TREASURY_FEE_BPS) / BPS_DENOMINATOR;
        uint256 operatorPayout = amount - fee;
        address operator = esc.nodeOperator;

        esc.status = EscrowStatus.SETTLED;
        esc.verifiedNullifier = txNullifier;
        totalVolumeMicroUsdc += amount;
        totalTreasuryFeesMicroUsdc += fee;

        emit UsdcEscrowSettled(escrowKey, txNullifier, operator, operatorPayout, fee);

        // Interactions: atomic 99.5% operator payout + 0.5% treasury fee
        _safeTransfer(usdcToken, operator, operatorPayout);
        if (fee > 0) {
            _safeTransfer(usdcToken, treasuryWallet, fee);
        }
    }

    /**
     * @notice Direct router-authorized atomic USDC settlement for high-frequency DePIN requests.
     *         If `buyer == address(this)`, pays from pre-funded contract balance; otherwise pulls
     *         from `buyer` via `transferFrom` and splits 99.50% operator / 0.50% treasury atomically.
     */
    function settleDirectUsdc(
        bytes32 settlementKey,
        address buyer,
        address nodeOperator,
        uint256 grossAmountMicroUsdc
    ) external onlyRouterAuthority nonReentrant {
        if (buyer == address(0) || nodeOperator == address(0)) revert InvalidAddress();
        if (grossAmountMicroUsdc == 0) revert InvalidAmount();
        if (slashedNodes[nodeOperator]) revert NodeSlashed(nodeOperator);
        if (settledDirectKeys[settlementKey]) revert SettlementAlreadyExecuted(settlementKey);

        if (buyer == address(this)) {
            uint256 bal = usdcToken.balanceOf(address(this));
            if (bal < grossAmountMicroUsdc) revert InsufficientUsdcBalance(bal, grossAmountMicroUsdc);
        } else {
            uint256 buyerBal = usdcToken.balanceOf(buyer);
            if (buyerBal < grossAmountMicroUsdc) revert InsufficientUsdcBalance(buyerBal, grossAmountMicroUsdc);
            uint256 allow = usdcToken.allowance(buyer, address(this));
            if (allow < grossAmountMicroUsdc) revert InsufficientUsdcAllowance(allow, grossAmountMicroUsdc);
        }

        // Effects before interactions (CEI)
        uint256 fee = (grossAmountMicroUsdc * TREASURY_FEE_BPS) / BPS_DENOMINATOR;
        uint256 operatorPayout = grossAmountMicroUsdc - fee;

        settledDirectKeys[settlementKey] = true;
        totalVolumeMicroUsdc += grossAmountMicroUsdc;
        totalTreasuryFeesMicroUsdc += fee;

        emit DirectUsdcSettled(settlementKey, buyer, nodeOperator, operatorPayout, fee);

        // Interactions
        if (buyer != address(this)) {
            _safeTransferFrom(usdcToken, buyer, address(this), grossAmountMicroUsdc);
        }
        _safeTransfer(usdcToken, nodeOperator, operatorPayout);
        if (fee > 0) {
            _safeTransfer(usdcToken, treasuryWallet, fee);
        }
    }

    /**
     * @notice Refunds a funded USDC escrow to `buyer` if the SLA expired OR if the assigned
     *         node operator was slashed for Byzantine behavior.
     */
    function refundExpiredUsdcEscrow(bytes32 escrowKey) external nonReentrant {
        UsdcEscrow storage esc = usdcEscrows[escrowKey];
        if (esc.status != EscrowStatus.FUNDED) revert EscrowNotFunded();
        if (!slashedNodes[esc.nodeOperator] && block.timestamp <= esc.slaDeadline) {
            revert SlaNotExpired();
        }

        uint256 amount = esc.amountMicroUsdc;
        address buyer = esc.buyer;
        esc.status = EscrowStatus.REFUNDED;

        emit UsdcEscrowRefunded(escrowKey, buyer, amount);

        _safeTransfer(usdcToken, buyer, amount);
    }

    // =========================================================================
    // Native ETH Escrow Flow (Preserved for A2A Clear v1 Backwards Compatibility)
    // =========================================================================

    function fundEscrow(
        bytes32 escrowKey,
        address seller,
        uint256 escrowIdField,
        uint256 taskSpecHash,
        uint256 sellerCommitment,
        uint64 slaDeadline
    ) external payable {
        if (seller == address(0)) revert InvalidAddress();
        if (msg.value == 0) revert InvalidAmount();
        if (slashedNodes[seller]) revert NodeSlashed(seller);
        if (escrows[escrowKey].status != EscrowStatus.NONE) revert EscrowAlreadyExists();

        escrows[escrowKey] = Escrow({
            buyer: msg.sender,
            seller: seller,
            amountWei: msg.value,
            escrowIdField: escrowIdField,
            taskSpecHash: taskSpecHash,
            sellerCommitment: sellerCommitment,
            slaDeadline: slaDeadline,
            status: EscrowStatus.FUNDED,
            verifiedNullifier: bytes32(0)
        });

        emit EscrowFunded(escrowKey, msg.sender, seller, msg.value);
    }

    function settleEscrow(
        bytes32 escrowKey,
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) external nonReentrant {
        Escrow storage esc = escrows[escrowKey];
        if (esc.status != EscrowStatus.FUNDED) revert EscrowNotFunded();
        if (slashedNodes[esc.seller]) revert NodeSlashed(esc.seller);

        if (
            _pubSignals[1] != esc.escrowIdField ||
            _pubSignals[2] != esc.taskSpecHash ||
            _pubSignals[6] != esc.sellerCommitment
        ) {
            revert ProofEscrowMismatch();
        }

        bytes32 txNullifier = verifier.verifyTransaction(_pA, _pB, _pC, _pubSignals);

        uint256 amount = esc.amountWei;
        uint256 fee = (amount * TREASURY_FEE_BPS) / BPS_DENOMINATOR;
        uint256 sellerPayout = amount - fee;

        esc.status = EscrowStatus.SETTLED;
        esc.verifiedNullifier = txNullifier;
        totalVolumeWei += amount;
        totalTreasuryFeesWei += fee;

        emit EscrowSettled(escrowKey, txNullifier, sellerPayout, fee);

        (bool okSeller, ) = payable(esc.seller).call{value: sellerPayout}("");
        if (!okSeller) revert TransferFailed();

        if (fee > 0) {
            (bool okTreasury, ) = payable(treasuryWallet).call{value: fee}("");
            if (!okTreasury) revert TransferFailed();
        }
    }

    function refundExpiredEscrow(bytes32 escrowKey) external nonReentrant {
        Escrow storage esc = escrows[escrowKey];
        if (esc.status != EscrowStatus.FUNDED) revert EscrowNotFunded();
        if (!slashedNodes[esc.seller] && block.timestamp <= esc.slaDeadline) revert SlaNotExpired();

        uint256 amount = esc.amountWei;
        esc.status = EscrowStatus.REFUNDED;

        emit EscrowRefunded(escrowKey, esc.buyer, amount);

        (bool ok, ) = payable(esc.buyer).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // =========================================================================
    // Safe ERC-20 Helpers (handles both standard & non-bool-returning tokens)
    // =========================================================================

    function _safeTransfer(IERC20 token, address to, uint256 value) internal {
        (bool ok, bytes memory data) = address(token).call(
            abi.encodeWithSelector(IERC20.transfer.selector, to, value)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(IERC20 token, address from, address to, uint256 value) internal {
        (bool ok, bytes memory data) = address(token).call(
            abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, value)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
