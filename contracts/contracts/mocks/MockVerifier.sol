// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title MockVerifier — Deterministic IA2AVerifier Stub for Hardhat Escrow Settlement Tests
 */
contract MockVerifier {
    mapping(bytes32 => bool) public usedNullifiers;
    bool public shouldPass = true;

    function setShouldPass(bool _pass) external {
        shouldPass = _pass;
    }

    function verifyTransaction(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) external returns (bytes32 txNullifier) {
        require(shouldPass, "MOCK_PROOF_REJECTED");
        require(_pubSignals[0] == 1, "VERIFIED_FLAG_MUST_BE_1");
        txNullifier = keccak256(abi.encode(_pA, _pB, _pC, _pubSignals));
        require(!usedNullifiers[txNullifier], "NULLIFIER_ALREADY_USED");
        usedNullifiers[txNullifier] = true;
    }
}
