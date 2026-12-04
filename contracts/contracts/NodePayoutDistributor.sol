// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Distributor {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title NodePayoutDistributor — Gas-Efficient Batch USDC Reward Distributor for DePIN Nodes
 * @notice Scales Nexus Link DePIN payouts to thousands of global node operators:
 *         - `batchAccrueRewards(...)` lets `nexus-router` credit hundreds of operators in a single tx,
 *           sending ONE aggregated 0.50% (50 bps) fee transfer to `treasuryWallet`.
 *         - Operators pull accumulated micro-USDC via `claimRewards()` (or relayer `batchDistributePayouts`).
 *         - Enforces strict CEI, `nonReentrant` guard, batch idempotency, and `NodeSlashed` forfeiture.
 */
contract NodePayoutDistributor {
    uint256 public constant TREASURY_FEE_BPS = 50; // 0.50%
    uint256 public constant BPS_DENOMINATOR = 10_000;

    IERC20Distributor public immutable usdcToken;
    address public immutable treasuryWallet;
    address public routerAuthority;
    uint256 private _locked = 1;

    mapping(address => uint256) public claimableMicroUsdc;
    mapping(address => uint256) public totalClaimedMicroUsdc;
    mapping(address => bool) public slashedNodes;
    mapping(bytes32 => bool) public processedBatches;

    uint256 public totalReservedMicroUsdc;
    uint256 public totalTreasuryFeesDistributedMicroUsdc;
    uint256 public totalOperatorPayoutsClaimedMicroUsdc;

    event BatchRewardsAccrued(
        bytes32 indexed batchId,
        uint256 nodeCount,
        uint256 totalNetOperatorMicroUsdc,
        uint256 totalTreasuryFeeMicroUsdc
    );
    event OperatorPayoutClaimed(
        address indexed operatorWallet,
        uint256 amountMicroUsdc,
        uint256 lifetimeClaimedMicroUsdc
    );
    event SlashedRewardsForfeited(
        address indexed operatorWallet,
        bytes32 indexed slashId,
        uint256 forfeitedMicroUsdc
    );

    error ReentrancyBlocked();
    error InvalidAddress();
    error UnauthorizedRouter();
    error ArrayLengthMismatch();
    error EmptyBatch();
    error BatchAlreadyProcessed(bytes32 batchId);
    error NodeSlashed(address nodeWallet);
    error NothingToClaim();
    error InsufficientVaultBalance(uint256 available, uint256 required);
    error TransferFailed();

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

    constructor(address _usdcToken, address _treasuryWallet, address _routerAuthority) {
        if (_usdcToken == address(0) || _treasuryWallet == address(0) || _routerAuthority == address(0)) {
            revert InvalidAddress();
        }
        usdcToken = IERC20Distributor(_usdcToken);
        treasuryWallet = _treasuryWallet;
        routerAuthority = _routerAuthority;
    }

    /**
     * @notice Funds the payout vault with USDC (requires prior ERC-20 `approve`).
     */
    function depositVault(uint256 amountMicroUsdc) external nonReentrant {
        if (amountMicroUsdc == 0) revert NothingToClaim();
        _safeTransferFrom(usdcToken, msg.sender, address(this), amountMicroUsdc);
    }

    /**
     * @notice Batch-accrues rewards for N DePIN nodes in a single transaction, performing
     *         ONE aggregated 0.50% USDC fee transfer to `treasuryWallet` for gas efficiency.
     */
    function batchAccrueRewards(
        address[] calldata operators,
        uint256[] calldata grossAmountsMicroUsdc,
        bytes32 batchId
    ) external onlyRouterAuthority nonReentrant {
        uint256 len = operators.length;
        if (len == 0) revert EmptyBatch();
        if (len != grossAmountsMicroUsdc.length) revert ArrayLengthMismatch();
        if (processedBatches[batchId]) revert BatchAlreadyProcessed(batchId);

        uint256 totalGross = 0;
        uint256 totalNet = 0;
        uint256 totalFee = 0;

        for (uint256 i = 0; i < len; ) {
            address op = operators[i];
            uint256 gross = grossAmountsMicroUsdc[i];
            if (op == address(0)) revert InvalidAddress();
            if (slashedNodes[op]) revert NodeSlashed(op);

            uint256 fee = (gross * TREASURY_FEE_BPS) / BPS_DENOMINATOR;
            uint256 net = gross - fee;

            claimableMicroUsdc[op] += net;
            totalGross += gross;
            totalNet += net;
            totalFee += fee;

            unchecked {
                ++i;
            }
        }

        uint256 requiredVault = totalReservedMicroUsdc + totalNet + totalFee;
        uint256 vaultBal = usdcToken.balanceOf(address(this));
        if (vaultBal < requiredVault) revert InsufficientVaultBalance(vaultBal, requiredVault);

        // Effects before interaction (CEI)
        processedBatches[batchId] = true;
        totalReservedMicroUsdc += totalNet;
        totalTreasuryFeesDistributedMicroUsdc += totalFee;

        emit BatchRewardsAccrued(batchId, len, totalNet, totalFee);

        // Single aggregated treasury transfer across the entire batch!
        if (totalFee > 0) {
            _safeTransfer(usdcToken, treasuryWallet, totalFee);
        }
    }

    /**
     * @notice Allows an honest node operator to pull all accrued USDC rewards.
     */
    function claimRewards() external nonReentrant {
        _settleOperatorClaim(msg.sender);
    }

    /**
     * @notice Allows a relayer or operator batch job to push accrued claims for multiple
     *         honest operators in a single transaction.
     */
    function batchDistributePayouts(address[] calldata operators) external onlyRouterAuthority nonReentrant {
        uint256 len = operators.length;
        if (len == 0) revert EmptyBatch();
        for (uint256 i = 0; i < len; ) {
            _settleOperatorClaim(operators[i]);
            unchecked {
                ++i;
            }
        }
    }

    /**
     * @notice Marks a malicious node slashed and forfeits any unclaimed USDC to the Treasury.
     */
    function slashOperator(address operatorWallet, bytes32 slashId) external onlyRouterAuthority nonReentrant {
        if (operatorWallet == address(0)) revert InvalidAddress();
        slashedNodes[operatorWallet] = true;

        uint256 forfeited = claimableMicroUsdc[operatorWallet];
        if (forfeited > 0) {
            claimableMicroUsdc[operatorWallet] = 0;
            totalReservedMicroUsdc -= forfeited;
            totalTreasuryFeesDistributedMicroUsdc += forfeited;
        }

        emit SlashedRewardsForfeited(operatorWallet, slashId, forfeited);

        if (forfeited > 0) {
            _safeTransfer(usdcToken, treasuryWallet, forfeited);
        }
    }

    function _settleOperatorClaim(address operatorWallet) internal {
        if (slashedNodes[operatorWallet]) revert NodeSlashed(operatorWallet);
        uint256 amount = claimableMicroUsdc[operatorWallet];
        if (amount == 0) revert NothingToClaim();

        uint256 vaultBal = usdcToken.balanceOf(address(this));
        if (vaultBal < amount) revert InsufficientVaultBalance(vaultBal, amount);

        // CEI: Zero balance BEFORE external ERC-20 transfer
        claimableMicroUsdc[operatorWallet] = 0;
        totalReservedMicroUsdc -= amount;
        totalClaimedMicroUsdc[operatorWallet] += amount;
        totalOperatorPayoutsClaimedMicroUsdc += amount;

        emit OperatorPayoutClaimed(operatorWallet, amount, totalClaimedMicroUsdc[operatorWallet]);

        _safeTransfer(usdcToken, operatorWallet, amount);
    }

    function _safeTransfer(IERC20Distributor token, address to, uint256 value) internal {
        (bool ok, bytes memory data) = address(token).call(
            abi.encodeWithSelector(IERC20Distributor.transfer.selector, to, value)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(IERC20Distributor token, address from, address to, uint256 value) internal {
        (bool ok, bytes memory data) = address(token).call(
            abi.encodeWithSelector(IERC20Distributor.transferFrom.selector, from, to, value)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
