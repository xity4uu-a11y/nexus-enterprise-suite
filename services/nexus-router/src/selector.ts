import type { ClientGeoHint, NodeSelectionCandidate, RegisteredDepinNode } from "./types";

const EARTH_RADIUS_KM = 6371;

const REGION_CENTROIDS: Record<string, { lat: number; lon: number }> = {
  "us-east": { lat: 40.7128, lon: -74.006 },
  "us-west": { lat: 37.7749, lon: -122.4194 },
  "eu-west": { lat: 51.5074, lon: -0.1278 },
  "eu-central": { lat: 50.1109, lon: 8.6821 },
  "ap-south": { lat: 1.3521, lon: 103.8198 },
  "ap-northeast": { lat: 35.6762, lon: 139.6503 },
};

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Exact Haversine great-circle distance in kilometers between two WGS84 coordinates.
 */
export function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function resolveClientCoords(hint?: ClientGeoHint): { lat: number; lon: number } | null {
  if (!hint) return null;
  if (typeof hint.lat === "number" && typeof hint.lon === "number") {
    return { lat: hint.lat, lon: hint.lon };
  }
  if (hint.region) {
    const centroid = REGION_CENTROIDS[hint.region.trim().toLowerCase()];
    if (centroid) return centroid;
  }
  return null;
}

/**
 * Deterministic 4-factor DePIN node scoring & selection:
 *  - Filters: ACTIVE, not stale, reputation > minReputation (default 500), capacity available
 *  - Geo Proximity (40%): Haversine distance decay `1 / (1 + distKm / 500)`
 *  - TrustChain Reputation (25%): normalized `(reputation - 500) / 500`
 *  - Least-Loaded Capacity (20%): `1 - (activeLoad / maxConcurrency)`
 *  - Collateral Bond Stake (15%): logarithmic stake trust bonus
 */
export function selectBestDepinNodes(params: {
  nodes: RegisteredDepinNode[];
  clientGeo?: ClientGeoHint;
  count: number;
  minReputation?: number;
  staleAfterMs?: number;
  nowMs?: number;
}): NodeSelectionCandidate[] {
  const minRep = params.minReputation ?? 500;
  const staleAfterMs = params.staleAfterMs ?? 90_000;
  const nowMs = params.nowMs ?? Date.now();
  const clientCoords = resolveClientCoords(params.clientGeo);

  const eligible = params.nodes.filter((n) => {
    if (n.status !== "ACTIVE") return false;
    if (nowMs - n.lastHeartbeatMs > staleAfterMs) return false;
    if (n.reputationScore <= minRep) return false;
    if (n.activeLoad >= n.maxConcurrency) return false;
    return true;
  });

  const scored: NodeSelectionCandidate[] = eligible.map((node) => {
    let distanceKm = 2500;
    let geoScore = 0.5;
    if (clientCoords) {
      distanceKm = Math.round(haversineDistanceKm(clientCoords.lat, clientCoords.lon, node.geo.lat, node.geo.lon));
      geoScore = 1 / (1 + distanceKm / 500);
    } else if (params.clientGeo?.country && node.geo.country.toUpperCase() === params.clientGeo.country.toUpperCase()) {
      distanceKm = 200;
      geoScore = 0.9;
    }

    const reputationScore = Math.max(0, Math.min(1, (node.reputationScore - 500) / 500));
    const loadScore = Math.max(0, Math.min(1, 1 - node.activeLoad / Math.max(1, node.maxConcurrency)));
    // Log-normalized stake weight: $1,000 -> ~0.3, $10,000 -> ~0.65, $100,000+ -> 1.0
    const bondUsd = Math.max(1, node.collateralBondMicroUsd / 1_000_000);
    const stakeScore = Math.max(0, Math.min(1, Math.log10(bondUsd) / 5));

    const compositeScore = Number(
      (geoScore * 0.4 + reputationScore * 0.25 + loadScore * 0.2 + stakeScore * 0.15).toFixed(4)
    );

    return {
      node,
      distanceKm,
      compositeScore,
      breakdown: {
        geoScore: Number(geoScore.toFixed(4)),
        reputationScore: Number(reputationScore.toFixed(4)),
        loadScore: Number(loadScore.toFixed(4)),
        stakeScore: Number(stakeScore.toFixed(4)),
      },
    };
  });

  scored.sort((a, b) => b.compositeScore - a.compositeScore || a.distanceKm - b.distanceKm);
  return scored.slice(0, Math.max(1, params.count));
}
