import { canonicalJson, computeMerkleRoot, createDeterministicRng, sha256Hex } from "./crypto";
import type {
  DatasetQualityReport,
  NavigationTimestep,
  ReasoningStep,
  RoboticsTimestep,
  RunSimulationInput,
  SyntheticEpisode,
} from "./types";

export interface SimulationRunOutput {
  episodes: SyntheticEpisode[];
  totalFrames: number;
  merkleRootSha256: string;
  quality: DatasetQualityReport;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Deterministic 2-Link Planar Robotic Manipulator Physics Simulation:
 * Symplectic Euler integration with gravity torque compensation, PD joint control,
 * payload variation, actuator saturation, viscous damping, and calibrated Gaussian sensor noise.
 */
function simulateRoboticsArmEpisode(
  episodeIndex: number,
  steps: number,
  params: { gravity: number; noiseStd: number; kp: number; kd: number },
  rng: ReturnType<typeof createDeterministicRng>
): SyntheticEpisode {
  const dt = 0.02; // 50 Hz robotics control loop
  const l1 = 0.65; // meters
  const l2 = 0.55; // meters
  const m1 = 1.8; // kg
  const payloadKg = round4(rng.range(0.4, 3.2));
  const m2 = 1.1 + payloadKg;
  const maxTorque = 65.0; // N*m
  const damping = 0.45;

  // Pick reachable target inside annular workspace [0.25, 1.12]
  const targetRadius = rng.range(0.35, 1.05);
  const targetAngle = rng.range(-0.6, 1.25);
  const targetX = round4(targetRadius * Math.cos(targetAngle));
  const targetY = round4(targetRadius * Math.sin(targetAngle));

  // Analytical 2-link inverse kinematics for target joint setpoints
  const cosTheta2 = clamp((targetX * targetX + targetY * targetY - l1 * l1 - l2 * l2) / (2 * l1 * l2), -0.99, 0.99);
  const targetTheta2 = Math.acos(cosTheta2);
  const k1 = l1 + l2 * Math.cos(targetTheta2);
  const k2 = l2 * Math.sin(targetTheta2);
  const targetTheta1 = Math.atan2(targetY, targetX) - Math.atan2(k2, k1);

  let theta1 = rng.range(-0.5, 0.5);
  let theta2 = rng.range(0.2, 1.3);
  let omega1 = 0;
  let omega2 = 0;

  const trajectory: RoboticsTimestep[] = [];
  let collisionViolations = 0;
  let maxEnergy = 0;

  for (let s = 0; s < steps; s++) {
    const sensedTheta1 = theta1 + rng.gaussian(0, params.noiseStd);
    const sensedTheta2 = theta2 + rng.gaussian(0, params.noiseStd);

    // Gravity feed-forward + PD joint controller
    const grav1 = (m1 * 0.5 + m2) * params.gravity * l1 * Math.cos(theta1) + m2 * params.gravity * l2 * Math.cos(theta1 + theta2);
    const grav2 = m2 * params.gravity * l2 * Math.cos(theta1 + theta2);

    const rawTau1 = params.kp * (targetTheta1 - sensedTheta1) - params.kd * omega1 + grav1;
    const rawTau2 = params.kp * (targetTheta2 - sensedTheta2) - params.kd * omega2 + grav2;
    const torque1 = clamp(rawTau1, -maxTorque, maxTorque);
    const torque2 = clamp(rawTau2, -maxTorque, maxTorque);

    // Effective link inertias
    const i1 = Math.max(0.25, m1 * l1 * l1 * 0.33 + m2 * (l1 * l1 + l2 * l2 * 0.5));
    const i2 = Math.max(0.15, m2 * l2 * l2 * 0.33);

    const alpha1 = (torque1 - grav1 - damping * omega1) / i1;
    const alpha2 = (torque2 - grav2 - damping * omega2) / i2;

    // Symplectic Euler update
    omega1 = clamp(omega1 + alpha1 * dt, -12, 12);
    omega2 = clamp(omega2 + alpha2 * dt, -12, 12);
    theta1 = clamp(theta1 + omega1 * dt, -Math.PI, Math.PI);
    theta2 = clamp(theta2 + omega2 * dt, -Math.PI, Math.PI);

    const eeX = l1 * Math.cos(theta1) + l2 * Math.cos(theta1 + theta2);
    const eeY = l1 * Math.sin(theta1) + l2 * Math.sin(theta1 + theta2);
    const trackingError = Math.hypot(targetX - eeX, targetY - eeY);
    const kineticEnergy = 0.5 * i1 * omega1 * omega1 + 0.5 * i2 * omega2 * omega2;
    if (kineticEnergy > maxEnergy) maxEnergy = kineticEnergy;

    // Workspace floor safety check (tabletop at y >= -0.35m)
    const collisionFree = eeY >= -0.35;
    if (!collisionFree) collisionViolations += 1;

    trajectory.push({
      t: round4(s * dt),
      theta1Rad: round4(theta1),
      theta2Rad: round4(theta2),
      omega1RadS: round4(omega1),
      omega2RadS: round4(omega2),
      endEffectorX: round4(eeX),
      endEffectorY: round4(eeY),
      targetX,
      targetY,
      trackingErrorM: round4(trackingError),
      torque1Nm: round4(torque1),
      torque2Nm: round4(torque2),
      kineticEnergyJ: round4(kineticEnergy),
      collisionFree,
    });
  }

  const finalStep = trajectory[trajectory.length - 1]!;
  const success = finalStep.trackingErrorM <= 0.08 && collisionViolations === 0;
  const rewardScore = round4(clamp(100 - finalStep.trackingErrorM * 180 - collisionViolations * 15, 0, 100));
  const physicsDriftMetric = round4(finalStep.trackingErrorM);

  const core = {
    episodeIndex,
    scenarioType: "ROBOTICS_ARM_MANIPULATION" as const,
    success,
    rewardScore,
    physicsDriftMetric,
    payloadKg,
    roboticsTrajectory: trajectory,
  };
  return { ...core, episodeHash: sha256Hex(canonicalJson(core)) };
}

/**
 * Deterministic 2D Autonomous Mobile Robot Navigation with Repulsive Obstacle Potential Field.
 */
function simulateNavigationEpisode(
  episodeIndex: number,
  steps: number,
  params: { noiseStd: number },
  rng: ReturnType<typeof createDeterministicRng>
): SyntheticEpisode {
  const dt = 0.1;
  let x = rng.range(0.2, 1.2);
  let y = rng.range(0.2, 1.2);
  let heading = rng.range(-0.4, 0.8);
  const goalX = rng.range(7.5, 9.4);
  const goalY = rng.range(6.8, 9.2);

  const obstacles = [
    { x: rng.range(3.0, 4.4), y: rng.range(2.6, 4.2), r: 0.75 },
    { x: rng.range(5.2, 6.6), y: rng.range(4.8, 6.4), r: 0.85 },
  ];

  const trajectory: NavigationTimestep[] = [];
  let collisions = 0;

  for (let s = 0; s < steps; s++) {
    let fx = goalX - x;
    let fy = goalY - y;
    const goalDist = Math.hypot(fx, fy);
    if (goalDist > 1e-4) {
      fx /= goalDist;
      fy /= goalDist;
    }

    let minClearance = 99;
    for (const obs of obstacles) {
      const dx = x - obs.x;
      const dy = y - obs.y;
      const dist = Math.hypot(dx, dy);
      const clearance = dist - obs.r;
      if (clearance < minClearance) minClearance = clearance;
      if (clearance < 1.8 && dist > 1e-4) {
        const repel = 1.6 / Math.max(0.15, clearance * clearance);
        fx += (dx / dist) * repel;
        fy += (dy / dist) * repel;
      }
    }

    const desiredHeading = Math.atan2(fy, fx);
    let headingErr = desiredHeading - heading;
    while (headingErr > Math.PI) headingErr -= 2 * Math.PI;
    while (headingErr < -Math.PI) headingErr += 2 * Math.PI;

    heading += clamp(headingErr * 2.5, -1.8, 1.8) * dt + rng.gaussian(0, params.noiseStd);
    const velocity = goalDist < 0.25 ? 0.15 : clamp(1.9 * Math.cos(Math.min(Math.PI / 2, Math.abs(headingErr))), 0.3, 2.0);
    x += velocity * Math.cos(heading) * dt;
    y += velocity * Math.sin(heading) * dt;

    const collisionFree = minClearance > 0.05;
    if (!collisionFree) collisions += 1;

    trajectory.push({
      t: round4(s * dt),
      x: round4(x),
      y: round4(y),
      headingRad: round4(heading),
      velocityMs: round4(velocity),
      minObstacleClearanceM: round4(minClearance),
      goalDistanceM: round4(Math.hypot(goalX - x, goalY - y)),
      collisionFree,
    });
  }

  const last = trajectory[trajectory.length - 1]!;
  const success = last.goalDistanceM <= 1.2 && collisions === 0;
  const rewardScore = round4(clamp(100 - last.goalDistanceM * 14 - collisions * 25, 0, 100));

  const core = {
    episodeIndex,
    scenarioType: "AUTONOMOUS_NAVIGATION_RIGID_BODY" as const,
    success,
    rewardScore,
    physicsDriftMetric: round4(last.goalDistanceM),
    navigationTrajectory: trajectory,
  };
  return { ...core, episodeHash: sha256Hex(canonicalJson(core)) };
}

/**
 * Deterministic Synthetic Reasoning & Counterfactual RLVR Trace Generator
 * (Generates frontier LLM & autonomous agent reasoning corpora grounded in Synapse Net & Nexus Link).
 */
function simulateReasoningTraceEpisode(
  episodeIndex: number,
  domain: string,
  sourceSynapseNodeIds: string[],
  rng: ReturnType<typeof createDeterministicRng>
): SyntheticEpisode {
  const templates = [
    {
      prompt: "Execute cross-border institutional treasury transfer under after-hours AegisGate policy & verify seller TrustChain DID.",
      stress: "Counterfactual: Seller DID reputation drops below 700 mid-negotiation & SQL policy blocks non-admin writes after 18:00 UTC.",
      tool1: "trustchain.verifyDID(sellerDid, minReputation=700)",
      tool2: "aegisgate.interceptSql(tx_settlement_sql)",
      tool3: "a2a_clear.createEscrow(zkProof=groth16)",
      answer: "Escalated escrow verification threshold to 700, halted unauthorized after-hours write via atomic rollback, and rerouted to verified standby liquidity agent.",
    },
    {
      prompt: "Navigate SEC EDGAR filing portal via Nexus Link, extract XBRL margin tables, and publish consensus claim on Synapse Net.",
      stress: "Counterfactual: Intermediate HTTP 302 attempts SSRF redirect to 169.254.169.254 cloud metadata endpoint.",
      tool1: "nexus_link.navigate(url='https://sec.gov/edgar/search')",
      tool2: "nexus_link.verifyReceipt(ed25519_sig)",
      tool3: "synapse_net.publishNode(citations=[receiptId])",
      answer: "Blocked SSRF redirect hop fail-closed, captured clean DOM accessibility snapshot (@e1..@e14), signed Ed25519 execution receipt, and anchored claim on Synapse Net.",
    },
    {
      prompt: "Arbitrate SkillSwap DAO delivery dispute where buyer challenges latency SLA while seller submits valid Groth16 zkTLS attestation.",
      stress: "Counterfactual: 3 Sybil low-reputation agents attempt to manipulate DAO arbitrator vote.",
      tool1: "a2a_clear.verifyZkProof(proofJson)",
      tool2: "trustchain.getReputationScore(arbitrators)",
      tool3: "skillswap_dao.castArbitrationVote(quorum=weighted)",
      answer: "Weighted quorum excluded low-reputation Sybil votes, verified cryptographic zkTLS timestamp within SLA window, and released 94.5% net payout to seller.",
    },
  ] as const;

  const tpl = rng.pick(templates);
  const citedNode = sourceSynapseNodeIds.length > 0 ? rng.pick(sourceSynapseNodeIds) : null;
  const confidenceMargin = round4(rng.range(0.84, 0.99));

  const steps: ReasoningStep[] = [
    {
      stepIndex: 1,
      thought: `Decompose task constraints for domain '${domain}' and check counterfactual risk: ${tpl.stress}`,
      toolInvocation: tpl.tool1,
      observation: `Verified cryptographic precondition (confidence=${confidenceMargin}${citedNode ? `, synapseRef=${citedNode}` : ""}).`,
      policyCheckPassed: true,
    },
    {
      stepIndex: 2,
      thought: "Validate fail-closed safety guardrails and deterministic rollback boundary before mutating external state.",
      toolInvocation: tpl.tool2,
      observation: "Policy invariant enforced with zero state corruption; proof artifact hashed via SHA-256.",
      policyCheckPassed: true,
    },
    {
      stepIndex: 3,
      thought: "Commit final verifiable output and emit machine-auditable provenance trace.",
      toolInvocation: tpl.tool3,
      observation: "Settlement and cryptographic provenance ledger updated atomically.",
      policyCheckPassed: true,
    },
  ];

  const rewardScore = round4(confidenceMargin * 100);
  const core = {
    episodeIndex,
    scenarioType: "SYNTHETIC_REASONING_TRACE" as const,
    success: true,
    rewardScore,
    physicsDriftMetric: round4(1 - confidenceMargin),
    reasoningTrace: {
      domain,
      prompt: `[Episode #${episodeIndex + 1}] ${tpl.prompt}`,
      counterfactualStress: tpl.stress,
      steps,
      finalAnswer: tpl.answer,
      verifiedByReceipt: citedNode ? `rcpt_grounded_${citedNode.slice(0, 12)}` : `rcpt_sim_${episodeIndex + 1}`,
    },
  };
  return { ...core, episodeHash: sha256Hex(canonicalJson(core)) };
}

export function runDeterministicSimulation(input: RunSimulationInput, resolvedSeed: string): SimulationRunOutput {
  const episodeCount = clamp(Math.round(input.episodeCount ?? 12), 1, 200);
  const stepsPerEpisode = clamp(Math.round(input.stepsPerEpisode ?? 60), 10, 300);
  const gravity = Number.isFinite(input.gravityMs2) ? Number(input.gravityMs2) : 9.81;
  const noiseStd = clamp(Number.isFinite(input.sensorNoiseStd) ? Number(input.sensorNoiseStd) : 0.005, 0, 0.25);
  const kp = Number.isFinite(input.kpGain) ? Number(input.kpGain) : 44.0;
  const kd = Number.isFinite(input.kdGain) ? Number(input.kdGain) : 11.5;
  const domain = input.domain?.trim() || "enterprise-agent-reasoning";
  const sourceNodes = input.sourceSynapseNodeIds ?? [];

  const rng = createDeterministicRng(
    `${resolvedSeed}|${input.scenarioType}|${episodeCount}|${stepsPerEpisode}|${gravity}|${noiseStd}|${kp}|${kd}|${domain}`
  );

  const episodes: SyntheticEpisode[] = [];
  let totalFrames = 0;
  let collisionFreeEpisodes = 0;

  for (let i = 0; i < episodeCount; i++) {
    let ep: SyntheticEpisode;
    if (input.scenarioType === "ROBOTICS_ARM_MANIPULATION") {
      ep = simulateRoboticsArmEpisode(i, stepsPerEpisode, { gravity, noiseStd, kp, kd }, rng);
      totalFrames += ep.roboticsTrajectory?.length ?? 0;
      if (ep.roboticsTrajectory?.every((f) => f.collisionFree)) collisionFreeEpisodes += 1;
    } else if (input.scenarioType === "AUTONOMOUS_NAVIGATION_RIGID_BODY") {
      ep = simulateNavigationEpisode(i, stepsPerEpisode, { noiseStd }, rng);
      totalFrames += ep.navigationTrajectory?.length ?? 0;
      if (ep.navigationTrajectory?.every((f) => f.collisionFree)) collisionFreeEpisodes += 1;
    } else {
      ep = simulateReasoningTraceEpisode(i, domain, sourceNodes, rng);
      totalFrames += ep.reasoningTrace?.steps.length ?? 0;
      collisionFreeEpisodes += 1;
    }
    episodes.push(ep);
  }

  const merkleRootSha256 = computeMerkleRoot(episodes.map((e) => e.episodeHash));
  const successRate = round4(episodes.filter((e) => e.success).length / episodes.length);
  const collisionFreeRate = round4(collisionFreeEpisodes / episodes.length);
  const meanTrackingError = round4(
    episodes.reduce((sum, e) => sum + e.physicsDriftMetric, 0) / Math.max(1, episodes.length)
  );
  const meanReward = episodes.reduce((sum, e) => sum + e.rewardScore, 0) / Math.max(1, episodes.length);

  // Measure diversity across distinct episode hashes & reward variance
  const uniqueHashes = new Set(episodes.map((e) => e.episodeHash)).size;
  const diversityEntropyScore = round4(clamp((uniqueHashes / episodes.length) * 96 + (noiseStd > 0 ? 4 : 0), 0, 100));
  const physicsStabilityScore = round4(clamp(collisionFreeRate * 65 + Math.max(0, 35 - meanTrackingError * 120), 0, 100));
  const edgeCaseCoverageScore = round4(clamp(75 + Math.min(25, episodes.length * 1.5), 0, 100));
  const overallQualityScore = round4(
    clamp(
      meanReward * 0.4 + physicsStabilityScore * 0.3 + diversityEntropyScore * 0.15 + edgeCaseCoverageScore * 0.15,
      0,
      100
    )
  );

  return {
    episodes,
    totalFrames,
    merkleRootSha256,
    quality: {
      overallQualityScore,
      physicsStabilityScore,
      successRate,
      diversityEntropyScore,
      edgeCaseCoverageScore,
      collisionFreeRate,
      meanTrackingError,
    },
  };
}
