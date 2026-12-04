import type {
  ConsensusStatus,
  KnowledgeAttestationRecord,
  KnowledgeEdgeRecord,
  KnowledgeNodeRecord,
  SubgraphResult,
} from "./types";

/**
 * Anti-Sybil Trust Weight Curve:
 * Converts a TrustChain ID reputation score (0..1000) into a super-linear consensus weight.
 * Low-trust/Sybil bots (<300) receive 0.05 weight; INSTITUTIONAL agents (920+) receive ~0.85+.
 */
export function computeTrustWeight(reputationScore: number): number {
  const clamped = Math.max(0, Math.min(1000, Number.isFinite(reputationScore) ? reputationScore : 500));
  if (clamped < 300) return 0.05;
  const normalized = (clamped - 200) / 800;
  return Number(Math.pow(normalized, 1.5).toFixed(4));
}

export interface ConsensusEvaluation {
  confidence: number;
  status: ConsensusStatus;
  endorsementCount: number;
  challengeCount: number;
}

/**
 * Computes deterministic collective confidence (0.0 .. 1.0) from:
 * 1) Author reputation prior (with Nexus Link receipt citation bonus)
 * 2) Reputation-weighted ENDORSE / VERIFY / CHALLENGE attestations
 * 3) Incoming graph edges (SUPPORTS / VERIFIES vs CONTRADICTS)
 */
export function evaluateNodeConsensus(params: {
  authorReputation: number;
  citationCount: number;
  attestations: KnowledgeAttestationRecord[];
  incomingEdges: KnowledgeEdgeRecord[];
}): ConsensusEvaluation {
  const authorWeight = computeTrustWeight(params.authorReputation);
  const citationBoost = Math.min(0.25, params.citationCount * 0.12);

  // Author provides a modest prior; collective consensus must come from peer verifiers
  let positiveMass = authorWeight * 0.65 + citationBoost;
  let negativeMass = 0.25; // Bayesian baseline skepticism

  let endorsementCount = 0;
  let challengeCount = 0;

  for (const att of params.attestations) {
    const receiptBonus = att.evidenceReceiptId ? 1.25 : 1.0;
    if (att.stance === "VERIFY") {
      positiveMass += att.trustWeight * 1.4 * receiptBonus;
      endorsementCount += 1;
    } else if (att.stance === "ENDORSE") {
      positiveMass += att.trustWeight * 1.0 * receiptBonus;
      endorsementCount += 1;
    } else if (att.stance === "CHALLENGE") {
      negativeMass += att.trustWeight * 1.6 * receiptBonus;
      challengeCount += 1;
    }
  }

  for (const edge of params.incomingEdges) {
    if (edge.relation === "VERIFIES") {
      positiveMass += edge.weight * 0.6;
    } else if (edge.relation === "SUPPORTS") {
      positiveMass += edge.weight * 0.4;
    } else if (edge.relation === "CONTRADICTS") {
      negativeMass += edge.weight * 0.9;
    }
  }

  const totalMass = positiveMass + negativeMass;
  const rawConfidence = totalMass > 0 ? positiveMass / totalMass : 0.5;
  const confidence = Number(Math.max(0, Math.min(1, rawConfidence)).toFixed(4));
  const contradictionRatio = totalMass > 0 ? (negativeMass - 0.25) / totalMass : 0;

  let status: ConsensusStatus;
  if (confidence < 0.25) {
    status = "FLAGGED_HALLUCINATION";
  } else if (confidence < 0.45 || contradictionRatio >= 0.35) {
    status = "CONTESTED";
  } else if (confidence >= 0.75) {
    status = "CONSENSUS_VERIFIED";
  } else {
    status = "EMERGING";
  }

  return { confidence, status, endorsementCount, challengeCount };
}

/**
 * Multi-hop BFS Knowledge Graph Traversal.
 */
export function buildSubgraph(
  rootNodeId: string,
  allNodes: KnowledgeNodeRecord[],
  allEdges: KnowledgeEdgeRecord[],
  maxDepth = 2
): SubgraphResult {
  const depthLimit = Math.max(1, Math.min(5, maxDepth));
  const nodeMap = new Map(allNodes.map((n) => [n.nodeId, n]));
  const visitedNodes = new Set<string>();
  const collectedEdges = new Map<string, KnowledgeEdgeRecord>();

  if (!nodeMap.has(rootNodeId)) {
    return { rootNodeId, depth: depthLimit, nodes: [], edges: [], averageConfidence: 0 };
  }

  const queue: Array<{ id: string; depth: number }> = [{ id: rootNodeId, depth: 0 }];
  visitedNodes.add(rootNodeId);

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= depthLimit) continue;

    for (const edge of allEdges) {
      if (edge.fromNodeId === current.id || edge.toNodeId === current.id) {
        collectedEdges.set(edge.edgeId, edge);
        const neighbor = edge.fromNodeId === current.id ? edge.toNodeId : edge.fromNodeId;
        if (!visitedNodes.has(neighbor) && nodeMap.has(neighbor)) {
          visitedNodes.add(neighbor);
          queue.push({ id: neighbor, depth: current.depth + 1 });
        }
      }
    }
  }

  const nodes = [...visitedNodes].map((id) => nodeMap.get(id)!).filter(Boolean);
  const edges = [...collectedEdges.values()];
  const averageConfidence =
    nodes.length > 0
      ? Number((nodes.reduce((sum, n) => sum + n.consensusConfidence, 0) / nodes.length).toFixed(4))
      : 0;

  return { rootNodeId, depth: depthLimit, nodes, edges, averageConfidence };
}

/**
 * Relevance-ranked semantic/keyword + consensus search over knowledge nodes.
 */
export function searchKnowledgeNodes(
  nodes: KnowledgeNodeRecord[],
  filters: { query?: string; domain?: string; tag?: string; minConfidence?: number }
): KnowledgeNodeRecord[] {
  const q = filters.query?.trim().toLowerCase() ?? "";
  const tokens = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];
  const domainFilter = filters.domain?.trim().toLowerCase();
  const tagFilter = filters.tag?.trim().toLowerCase();
  const minConfidence = filters.minConfidence ?? 0;

  const scored = nodes
    .filter((n) => {
      if (n.consensusConfidence < minConfidence) return false;
      if (domainFilter && n.domain.toLowerCase() !== domainFilter) return false;
      if (tagFilter && !n.tags.some((t) => t.toLowerCase() === tagFilter)) return false;
      return true;
    })
    .map((node) => {
      let score = node.consensusConfidence * 2;
      if (tokens.length > 0) {
        const haystack = `${node.title} ${node.summary} ${node.domain} ${node.tags.join(" ")} ${node.content}`.toLowerCase();
        let hits = 0;
        for (const token of tokens) {
          if (node.title.toLowerCase().includes(token)) hits += 3;
          else if (node.tags.some((t) => t.toLowerCase().includes(token))) hits += 2;
          else if (haystack.includes(token)) hits += 1;
        }
        if (hits === 0) return { node, score: -1 };
        score += hits * 1.5;
      }
      return { node, score };
    })
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score);

  return scored.map((s) => s.node);
}
