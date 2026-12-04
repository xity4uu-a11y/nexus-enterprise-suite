// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./MockUSDC.sol";

interface IReentrantTarget {
    function settleUsdcEscrow(
        bytes32 escrowKey,
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) external;

    function claimRewards() external;
}

/**
 * @title ReentrantUsdcAttacker — Malicious ERC-20 Hook Attempting Reentrancy During Transfer
 * @notice Tests both strict revert propagation AND captures the exact inner `ReentrancyBlocked()`
 *         custom error selector when attempting to re-enter `A2AClearEscrow` or `NodePayoutDistributor`.
 */
contract ReentrantUsdcAttacker is MockUSDC {
    address public attackTarget;
    uint8 public attackMode; // 0 = off, 1 = reenter settleUsdcEscrow, 2 = reenter claimRewards
    bool public catchInnerError;
    bytes32 public targetEscrowKey;
    uint256[8] public targetSignals;
    bool public reentrancyTriggered;
    bytes public lastRevertData;

    function armEscrowReentrancy(
        address _target,
        bytes32 _escrowKey,
        uint256[8] calldata _signals,
        bool _catchInnerError
    ) external {
        attackTarget = _target;
        targetEscrowKey = _escrowKey;
        targetSignals = _signals;
        attackMode = 1;
        catchInnerError = _catchInnerError;
        reentrancyTriggered = false;
        delete lastRevertData;
    }

    function armDistributorReentrancy(address _target, bool _catchInnerError) external {
        attackTarget = _target;
        attackMode = 2;
        catchInnerError = _catchInnerError;
        reentrancyTriggered = false;
        delete lastRevertData;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        bool ok = super.transfer(to, amount);

        if (attackMode == 1 && msg.sender == attackTarget && !reentrancyTriggered) {
            reentrancyTriggered = true;
            uint256[2] memory pA = [uint256(1), uint256(2)];
            uint256[2][2] memory pB = [[uint256(3), uint256(4)], [uint256(5), uint256(6)]];
            uint256[2] memory pC = [uint256(7), uint256(8)];

            if (catchInnerError) {
                try IReentrantTarget(attackTarget).settleUsdcEscrow(targetEscrowKey, pA, pB, pC, targetSignals) {
                    revert("REENTRANCY_UNEXPECTEDLY_SUCCEEDED");
                } catch (bytes memory err) {
                    lastRevertData = err;
                }
            } else {
                IReentrantTarget(attackTarget).settleUsdcEscrow(targetEscrowKey, pA, pB, pC, targetSignals);
            }
        } else if (attackMode == 2 && msg.sender == attackTarget && !reentrancyTriggered) {
            reentrancyTriggered = true;
            if (catchInnerError) {
                try IReentrantTarget(attackTarget).claimRewards() {
                    revert("REENTRANCY_UNEXPECTEDLY_SUCCEEDED");
                } catch (bytes memory err) {
                    lastRevertData = err;
                }
            } else {
                IReentrantTarget(attackTarget).claimRewards();
            }
        }

        return ok;
    }
}
