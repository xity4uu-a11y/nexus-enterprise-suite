// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title A2AVerifier — On-Chain BN254 Groth16 Verifier for A2A Clear Proof-of-Execution
 * @notice Verifies real Circom/snarkjs BN128 Groth16 ZK proofs directly on Ethereum & EVM L2s
 *         (Base, Arbitrum, Optimism, Polygon) using EIP-196 (0x06/0x07) & EIP-197 (0x08) precompiles.
 *
 * Pre-loaded in constructor with A2A Clear's live compiled `ProofOfExecution_Lean_v0.4` verification key:
 *   - Curve: BN128 (alt_bn128 / BN254)
 *   - Constraints: 857 R1CS
 *   - Public Signals (8):
 *       [0] verified (MUST == 1)
 *       [1] escrowIdField
 *       [2] taskSpecHash
 *       [3] maxPriceMicroUsd
 *       [4] slaDeadlineEpoch
 *       [5] minQualityScore
 *       [6] sellerCommitment
 *       [7] outputCommitment
 *   - VKey SHA-256: 0x920d64d7ffed9ae143b7ba178d429e7f126e8b8a9f83ac464c56691b5e2f35ef
 *
 * Also supports registering additional Groth16 VerifyingKeys (e.g., `proof_of_execution_zktls`
 * with 12 public signals or post-MPC production keys) via `registerVerifyingKey`.
 */
contract A2AVerifier {
    // BN254 base field modulus q
    uint256 internal constant PRIME_Q =
        21888242871839275222246405745257275088696311157297823662689037894645226208583;

    // BN254 scalar field order r (all public inputs MUST be strictly < SNARK_SCALAR_FIELD)
    uint256 public constant SNARK_SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    bytes32 public constant DEFAULT_CIRCUIT_ID = keccak256("ProofOfExecution_Lean_v0.4");
    bytes32 public constant DEFAULT_VKEY_SHA256 =
        0x920d64d7ffed9ae143b7ba178d429e7f126e8b8a9f83ac464c56691b5e2f35ef;

    struct G1Point {
        uint256 x;
        uint256 y;
    }

    /// @dev EIP-197 G2 Fq2 ordering: x = [x_imaginary (c1), x_real (c0)], y = [y_imaginary (c1), y_real (c0)]
    struct G2Point {
        uint256[2] x;
        uint256[2] y;
    }

    struct VerifyingKey {
        G1Point alpha1;
        G2Point beta2;
        G2Point gamma2;
        G2Point delta2;
        G1Point[] ic;
    }

    struct VerifiedTransactionRecord {
        bool verified;
        bytes32 circuitId;
        uint256 escrowIdField;
        uint256 taskSpecHash;
        uint256 maxPriceMicroUsd;
        uint256 slaDeadlineEpoch;
        uint256 minQualityScore;
        uint256 sellerCommitment;
        uint256 outputCommitment;
        uint64 verifiedAt;
        address submitter;
    }

    address public owner;
    mapping(bytes32 => VerifyingKey) internal verifyingKeys;
    mapping(bytes32 => bool) public circuitRegistered;
    mapping(bytes32 => VerifiedTransactionRecord) public verifiedTransactions;

    event VerifyingKeyRegistered(bytes32 indexed circuitId, uint256 publicInputsCount, address indexed by);
    event TransactionVerified(
        bytes32 indexed txNullifier,
        bytes32 indexed circuitId,
        uint256 indexed escrowIdField,
        uint256 sellerCommitment,
        uint256 outputCommitment,
        address submitter
    );
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error OnlyOwner();
    error CircuitNotRegistered(bytes32 circuitId);
    error InvalidVerifyingKeyLength();
    error PublicInputCountMismatch(uint256 expected, uint256 actual);
    error PublicInputOutOfField(uint256 index, uint256 value);
    error ProofVerifiedFlagFalse();
    error InvalidGroth16Proof();
    error TransactionAlreadyVerified(bytes32 txNullifier);
    error PrecompileCallFailed(uint8 precompile);

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    constructor() {
        owner = msg.sender;
        _initializeDefaultPoEVKey();
    }

    /**
     * @dev Loads exact constants from `artifacts/zk/verification_key.json` (ProofOfExecution_Lean_v0.4, nPublic=8)
     *      with EIP-197 G2 [c1, c0] coordinate transposition applied.
     */
    function _initializeDefaultPoEVKey() internal {
        VerifyingKey storage vk = verifyingKeys[DEFAULT_CIRCUIT_ID];

        vk.alpha1 = G1Point(
            1251312611074278213204850101121191083025627708744166221824357958267049485817,
            10041644557613444318410297763689098644344130566977314188188351491176703492983
        );
        vk.beta2 = G2Point(
            [
                18377764593279059485346740471959413347379108905902621695083923491803251348420,
                1461633529949765615739393637444667248471761681754352823131671272916213153970
            ],
            [
                20066671383001934404428375928611739753604304648653755953643832363570554394227,
                1128844218836789619530329467227423952350098413760894258569603771661855315800
            ]
        );
        vk.gamma2 = G2Point(
            [
                11559732032986387107991004021392285783925812861821192530917403151452391805634,
                10857046999023057135944570762232829481370756359578518086990519993285655852781
            ],
            [
                4082367875863433681332203403145435568316851327593401208105741076214120093531,
                8495653923123431417604973247489272438418190587263600148770280649306958101930
            ]
        );
        vk.delta2 = G2Point(
            [
                16414932173183959054946821393420034362506432798344956742090588410914354653327,
                5943825927369115383134789067066779522988638836962033775194463409605975751223
            ],
            [
                21877074122912962691121564485138351679487419435401253318638335312030685134567,
                21600140355004330397089006570697269010458546166633770972148992076102227713260
            ]
        );

        // IC[0..8] for nPublic = 8
        vk.ic.push(G1Point(
            15954319505573191596006841836585372953744294078472974833570538705277876043831,
            14889120520133967335600994009946798686504858300916150341653362443398331721143
        ));
        vk.ic.push(G1Point(
            2385988098257030176488956506744730321396816456604992350816493167755974981413,
            21833584221605768288899983990615931941881482231600735822033455470323119193531
        ));
        vk.ic.push(G1Point(
            18799624175430518666507548268761544692136246331702234067214223590526412639660,
            15554437630299867307522995822429245987243386916017907331634111986879657272137
        ));
        vk.ic.push(G1Point(
            16250243383315550691233033430964522940746068505587211510134184783403283359528,
            15226577575898978573820463964269044466394805809408295953149204554517780265804
        ));
        vk.ic.push(G1Point(
            2289711624994712770058543343126337917622111817582673564645700123405637932267,
            8028625136011352515991574175264072215180927603088934475158106184483377419987
        ));
        vk.ic.push(G1Point(
            16003216692089186125084616543561295559917107040468733455708108442342303978283,
            20050776750747639365572353033275370694683733630671361620746532007818406178469
        ));
        vk.ic.push(G1Point(
            19813369463402625199759322233576957804848904244781634285597558556580101886335,
            6295852562325083535069106219693166876265855117131571087553088025697364522332
        ));
        vk.ic.push(G1Point(
            11482537055253223251348251273725899879727931865789768142806116488922349638373,
            20980005199287156790409428601260577951604894554383901670837719108591659866409
        ));
        vk.ic.push(G1Point(
            2261314751740133388996431155781810417742151359361502727063910420830813330613,
            11735777796031289727879923071982081458129269847127293677326824888792513976920
        ));

        circuitRegistered[DEFAULT_CIRCUIT_ID] = true;
        emit VerifyingKeyRegistered(DEFAULT_CIRCUIT_ID, 8, msg.sender);
    }

    /**
     * @notice Registers or upgrades a Groth16 Verification Key for a named circuit
     *         (e.g., `keccak256("ProofOfExecution_zkTLS_v0.4")` or production MPC ceremony vkey).
     */
    function registerVerifyingKey(bytes32 circuitId, VerifyingKey calldata vk) external onlyOwner {
        if (vk.ic.length < 2) revert InvalidVerifyingKeyLength();

        VerifyingKey storage slot = verifyingKeys[circuitId];
        delete slot.ic;
        slot.alpha1 = vk.alpha1;
        slot.beta2 = vk.beta2;
        slot.gamma2 = vk.gamma2;
        slot.delta2 = vk.delta2;
        for (uint256 i = 0; i < vk.ic.length; i++) {
            slot.ic.push(vk.ic[i]);
        }

        circuitRegistered[circuitId] = true;
        emit VerifyingKeyRegistered(circuitId, vk.ic.length - 1, msg.sender);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Zero address");
        address prev = owner;
        owner = newOwner;
        emit OwnershipTransferred(prev, newOwner);
    }

    function getCircuitPublicInputCount(bytes32 circuitId) external view returns (uint256) {
        if (!circuitRegistered[circuitId]) revert CircuitNotRegistered(circuitId);
        return verifyingKeys[circuitId].ic.length - 1;
    }

    /**
     * @notice Pure view verification against the default `ProofOfExecution_Lean_v0.4` Groth16 vkey.
     */
    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) public view returns (bool) {
        uint256[] memory dynSignals = new uint256[](8);
        for (uint256 i = 0; i < 8; i++) {
            dynSignals[i] = _pubSignals[i];
        }
        return verifyProofWithCircuit(DEFAULT_CIRCUIT_ID, _pA, _pB, _pC, dynSignals);
    }

    /**
     * @notice Dynamic view verification against any registered Groth16 vkey (standard 8-signal or zkTLS 12-signal).
     *         Checks the BN254 Groth16 pairing equation:
     *           e(-A, B) * e(alpha, beta) * e(vk_x, gamma) * e(C, delta) == 1
     */
    function verifyProofWithCircuit(
        bytes32 circuitId,
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[] memory _pubSignals
    ) public view returns (bool) {
        if (!circuitRegistered[circuitId]) revert CircuitNotRegistered(circuitId);
        VerifyingKey storage vk = verifyingKeys[circuitId];

        uint256 expectedInputs = vk.ic.length - 1;
        if (_pubSignals.length != expectedInputs) {
            revert PublicInputCountMismatch(expectedInputs, _pubSignals.length);
        }

        // Accumulate vk_x = IC[0] + sum(pubSignals[i] * IC[i + 1]) using EIP-196 precompiles
        G1Point memory vkX = vk.ic[0];
        for (uint256 i = 0; i < expectedInputs; i++) {
            uint256 s = _pubSignals[i];
            if (s >= SNARK_SCALAR_FIELD) revert PublicInputOutOfField(i, s);
            if (s != 0) {
                vkX = _ecAdd(vkX, _ecMul(vk.ic[i + 1], s));
            }
        }

        G1Point memory negA = _ecNegate(G1Point(_pA[0], _pA[1]));

        uint256[24] memory pairingInput = [
            negA.x,
            negA.y,
            _pB[0][0],
            _pB[0][1],
            _pB[1][0],
            _pB[1][1],
            vk.alpha1.x,
            vk.alpha1.y,
            vk.beta2.x[0],
            vk.beta2.x[1],
            vk.beta2.y[0],
            vk.beta2.y[1],
            vkX.x,
            vkX.y,
            vk.gamma2.x[0],
            vk.gamma2.x[1],
            vk.gamma2.y[0],
            vk.gamma2.y[1],
            _pC[0],
            _pC[1],
            vk.delta2.x[0],
            vk.delta2.x[1],
            vk.delta2.y[0],
            vk.delta2.y[1]
        ];

        uint256[1] memory out;
        bool ok;
        assembly {
            ok := staticcall(sub(gas(), 2000), 0x08, pairingInput, 768, out, 32)
        }
        if (!ok) revert PrecompileCallFailed(0x08);
        return out[0] == 1;
    }

    /**
     * @notice Verifies a Groth16 Proof-of-Execution on-chain and records an immutable,
     *         replay-protected verification receipt proving the A2A transaction occurred.
     */
    function verifyTransaction(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[8] calldata _pubSignals
    ) external returns (bytes32 txNullifier) {
        if (_pubSignals[0] != 1) revert ProofVerifiedFlagFalse();

        txNullifier = computeTransactionNullifier(_pubSignals[1], _pubSignals[6], _pubSignals[7]);
        if (verifiedTransactions[txNullifier].verified) {
            revert TransactionAlreadyVerified(txNullifier);
        }

        if (!verifyProof(_pA, _pB, _pC, _pubSignals)) {
            revert InvalidGroth16Proof();
        }

        verifiedTransactions[txNullifier] = VerifiedTransactionRecord({
            verified: true,
            circuitId: DEFAULT_CIRCUIT_ID,
            escrowIdField: _pubSignals[1],
            taskSpecHash: _pubSignals[2],
            maxPriceMicroUsd: _pubSignals[3],
            slaDeadlineEpoch: _pubSignals[4],
            minQualityScore: _pubSignals[5],
            sellerCommitment: _pubSignals[6],
            outputCommitment: _pubSignals[7],
            verifiedAt: uint64(block.timestamp),
            submitter: msg.sender
        });

        emit TransactionVerified(
            txNullifier,
            DEFAULT_CIRCUIT_ID,
            _pubSignals[1],
            _pubSignals[6],
            _pubSignals[7],
            msg.sender
        );
    }

    function computeTransactionNullifier(
        uint256 escrowIdField,
        uint256 sellerCommitment,
        uint256 outputCommitment
    ) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(escrowIdField, sellerCommitment, outputCommitment));
    }

    function isTransactionVerified(
        uint256 escrowIdField,
        uint256 sellerCommitment,
        uint256 outputCommitment
    ) external view returns (bool) {
        bytes32 txNullifier = computeTransactionNullifier(escrowIdField, sellerCommitment, outputCommitment);
        return verifiedTransactions[txNullifier].verified;
    }

    function _ecNegate(G1Point memory p) internal pure returns (G1Point memory) {
        if (p.x == 0 && p.y == 0) return G1Point(0, 0);
        return G1Point(p.x, PRIME_Q - (p.y % PRIME_Q));
    }

    function _ecAdd(G1Point memory p1, G1Point memory p2) internal view returns (G1Point memory r) {
        uint256[4] memory input = [p1.x, p1.y, p2.x, p2.y];
        bool ok;
        assembly {
            ok := staticcall(sub(gas(), 2000), 0x06, input, 128, r, 64)
        }
        if (!ok) revert PrecompileCallFailed(0x06);
    }

    function _ecMul(G1Point memory p, uint256 s) internal view returns (G1Point memory r) {
        uint256[3] memory input = [p.x, p.y, s];
        bool ok;
        assembly {
            ok := staticcall(sub(gas(), 2000), 0x07, input, 96, r, 64)
        }
        if (!ok) revert PrecompileCallFailed(0x07);
    }
}
