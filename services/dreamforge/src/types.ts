export type SimulationScenarioType =
  | "ROBOTICS_ARM_MANIPULATION"
  | "AUTONOMOUS_NAVIGATION_RIGID_BODY"
  | "SYNTHETIC_REASONING_TRACE";

export type DatasetLicenseTier =
  | "RESEARCH_ACADEMIC"
  | "ENTERPRISE_AI_LAB"
  | "SOVEREIGN_ROBOTICS_OEM"
  | "EXCLUSIVE_BUYOUT";

export interface RoboticsTimestep {
  t: number;
  theta1Rad: number;
  theta2Rad: number;
  omega1RadS: number;
  omega2RadS: number;
  endEffectorX: number;
  endEffectorY: number;
  targetX: number;
  targetY: number;
  trackingErrorM: number;
  torque1Nm: number;
  torque2Nm: number;
  kineticEnergyJ: number;
  collisionFree: boolean;
}

export interface NavigationTimestep {
  t: number;
  x: number;
  y: number;
  headingRad: number;
  velocityMs: number;
  minObstacleClearanceM: number;
  goalDistanceM: number;
  collisionFree: boolean;
}

export interface ReasoningStep {
  stepIndex: number;
  thought: string;
  toolInvocation: string;
  observation: string;
  policyCheckPassed: boolean;
}

export interface SyntheticEpisode {
  episodeIndex: number;
  episodeHash: string;
  scenarioType: SimulationScenarioType;
  success: boolean;
  rewardScore: number;
  physicsDriftMetric: number;
  payloadKg?: number;
  roboticsTrajectory?: RoboticsTimestep[];
  navigationTrajectory?: NavigationTimestep[];
  reasoningTrace?: {
    domain: string;
    prompt: string;
    counterfactualStress: string;
    steps: ReasoningStep[];
    finalAnswer: string;
    verifiedByReceipt: string | null;
  };
}

export interface DatasetQualityReport {
  overallQualityScore: number;
  physicsStabilityScore: number;
  successRate: number;
  diversityEntropyScore: number;
  edgeCaseCoverageScore: number;
  collisionFreeRate: number;
  meanTrackingError: number;
}

export interface DatasetProvenanceManifest {
  datasetId: string;
  name: string;
  creatorDid: string;
  scenarioType: SimulationScenarioType;
  seed: string;
  episodeCount: number;
  totalFrames: number;
  merkleRootSha256: string;
  overallQualityScore: number;
  sourceSynapseNodeIds: string[];
  mintedAt: string;
  signerKeyId: string;
  signerPublicKeyHex: string;
  signatureHex: string;
}

export interface SyntheticDatasetRecord {
  datasetId: string;
  name: string;
  description: string;
  creatorDid: string;
  creatorName: string;
  scenarioType: SimulationScenarioType;
  seed: string;
  configJson: string;
  episodeCount: number;
  totalFrames: number;
  merkleRootSha256: string;
  quality: DatasetQualityReport;
  sourceSynapseNodeIds: string[];
  defaultLicensePriceMicroUsd: number;
  licenseCount: number;
  totalRevenueMicroUsd: number;
  manifest: DatasetProvenanceManifest;
  episodesPreview: SyntheticEpisode[];
  allEpisodesJson: string;
  createdAt: string;
}

export interface DatasetLicenseRecord {
  licenseId: string;
  datasetId: string;
  datasetName: string;
  buyerOrg: string;
  buyerDid: string;
  tier: DatasetLicenseTier;
  feeMicroUsd: number;
  treasuryRevenueMicroUsd: number;
  creatorRoyaltyMicroUsd: number;
  a2aFeeMicroUsd: number;
  escrowId: string | null;
  licenseHash: string;
  signatureHex: string;
  issuedAt: string;
}

export interface ProvenanceAuditEntry {
  seq: number;
  entryId: string;
  eventType: "DATASET_MINTED" | "LICENSE_ISSUED" | "KYC_REJECTED";
  actorDid: string;
  datasetId: string | null;
  payloadJson: string;
  previousHash: string;
  entryHash: string;
  signerKeyId: string;
  signatureHex: string;
  createdAt: string;
}

export interface AuditChainVerification {
  valid: boolean;
  checkedEntries: number;
  headHash: string;
  errors: string[];
}

export interface RunSimulationInput {
  name: string;
  description?: string;
  creatorDid: string;
  creatorName?: string;
  scenarioType: SimulationScenarioType;
  seed?: string;
  episodeCount?: number;
  stepsPerEpisode?: number;
  gravityMs2?: number;
  sensorNoiseStd?: number;
  kpGain?: number;
  kdGain?: number;
  domain?: string;
  sourceSynapseNodeIds?: string[];
  defaultLicensePriceMicroUsd?: number;
}

export interface IssueLicenseInput {
  buyerOrg: string;
  buyerDid: string;
  tier: DatasetLicenseTier;
  customFeeMicroUsd?: number;
}

export interface DreamForgeOverview {
  totalDatasets: number;
  totalEpisodes: number;
  totalFrames: number;
  averageQualityScore: number;
  totalLicensesIssued: number;
  totalLicensingVolumeMicroUsd: number;
  totalTreasuryRevenueMicroUsd: number;
  totalCreatorRoyaltiesMicroUsd: number;
  auditChainValid: boolean;
  auditEntries: number;
  signerKeyId: string;
  signerPublicKeyHex: string;
  datasets: Array<Omit<SyntheticDatasetRecord, "allEpisodesJson">>;
  recentLicenses: DatasetLicenseRecord[];
}
