#!/usr/bin/env bash
# ==============================================================================
# Nexus Link DePIN — One-Click Akash Network Mainnet Deploy Script
#
# Usage:
#   ./deploy-akash.sh \
#     --region frankfurt \
#     --wallet 0xYourBaseOrArbitrumUsdcWallet \
#     --key my-akash-wallet
#
# Supported --region values: global | frankfurt | singapore | us-east
# Add --dry-run to validate prerequisites and preview the rendered SDL safely.
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_SDL="${SCRIPT_DIR}/deploy.sdl.yaml"

# Defaults (override via CLI flags or environment variables)
REGION="${NEXUS_DEPLOY_REGION:-global}"
OPERATOR_WALLET="${NEXUS_BOND_ADDRESS:-}"
AKASH_KEY_NAME="${AKASH_KEY_NAME:-nexus-operator}"
AKASH_CHAIN_ID="${AKASH_CHAIN_ID:-akashnet-2}"
AKASH_NODE="${AKASH_NODE:-https://rpc.akashnet.net:443}"
AKASH_KEYRING_BACKEND="${AKASH_KEYRING_BACKEND:-os}"
AKASH_GAS_PRICES="${AKASH_GAS_PRICES:-0.025uakt}"
ROUTER_URL="${NEXUS_ROUTER_URL:-https://router.nexuslink.network}"
NODE_IMAGE="${NEXUS_NODE_IMAGE:-ghcr.io/xity4uu-a11y/nexus-node:v1.0.0}"
BOND_USD="${NEXUS_BOND_USD:-5000}"
SEED_FILE="${NEXUS_SEED_FILE:-${HOME}/.nexus-node/operator-seed.hex}"
DRY_RUN="false"

usage() {
  cat <<EOF
Nexus Link DePIN — Akash Mainnet One-Click Operator Deploy

Options:
  --region <name>     Placement region: global | frankfurt | singapore | us-east (default: global)
  --wallet <0x...>    Operator EVM wallet address on Base/Arbitrum for USDC rewards & bond (required)
  --key <name>        Local Akash CLI wallet key name (default: nexus-operator)
  --router <url>      Nexus DePIN Router URL (default: https://router.nexuslink.network)
  --image <ref>       Container image for nexus-node (default: ghcr.io/xity4uu-a11y/nexus-node:v1.0.0)
  --bond-usd <int>    Collateral bond size in USD, minimum 1000 (default: 5000)
  --dry-run           Render & validate SDL locally without broadcasting on-chain transactions
  -h, --help          Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --region)   REGION="$2"; shift 2 ;;
    --wallet)   OPERATOR_WALLET="$2"; shift 2 ;;
    --key)      AKASH_KEY_NAME="$2"; shift 2 ;;
    --router)   ROUTER_URL="$2"; shift 2 ;;
    --image)    NODE_IMAGE="$2"; shift 2 ;;
    --bond-usd) BOND_USD="$2"; shift 2 ;;
    --dry-run)  DRY_RUN="true"; shift ;;
    -h|--help)  usage; exit 0 ;;
    *) echo "[ERROR] Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

# 1. Validate inputs & map region metadata
case "${REGION}" in
  global)
    PLACEMENT_KEY="global"
    GEO_REGION="global"
    GEO_COUNTRY="US"
    GEO_CITY="Global-Edge"
    GEO_LAT="37.7749"
    GEO_LON="-122.4194"
    ;;
  frankfurt)
    PLACEMENT_KEY="frankfurt"
    GEO_REGION="eu-central"
    GEO_COUNTRY="DE"
    GEO_CITY="Frankfurt"
    GEO_LAT="50.1109"
    GEO_LON="8.6821"
    ;;
  singapore)
    PLACEMENT_KEY="singapore"
    GEO_REGION="ap-south"
    GEO_COUNTRY="SG"
    GEO_CITY="Singapore"
    GEO_LAT="1.3521"
    GEO_LON="103.8198"
    ;;
  us-east|us_east)
    PLACEMENT_KEY="us_east"
    GEO_REGION="us-east"
    GEO_COUNTRY="US"
    GEO_CITY="New York"
    GEO_LAT="40.7128"
    GEO_LON="-74.0060"
    ;;
  *)
    echo "[ERROR] Unsupported --region '${REGION}'. Choose: global | frankfurt | singapore | us-east" >&2
    exit 1
    ;;
esac

if [[ ! "${OPERATOR_WALLET}" =~ ^0x[0-9a-fA-F]{40}$ ]]; then
  echo "[ERROR] Valid EVM wallet address (--wallet 0x...) is required for USDC payouts." >&2
  exit 1
fi

if ! [[ "${BOND_USD}" =~ ^[0-9]+$ ]] || (( BOND_USD < 1000 )); then
  echo "[ERROR] --bond-usd must be an integer >= 1000 (anti-Sybil minimum collateral)." >&2
  exit 1
fi
BOND_MICRO_USD="$(( BOND_USD * 1000000 ))"

if [[ ! -f "${TEMPLATE_SDL}" ]]; then
  echo "[ERROR] Missing SDL template at ${TEMPLATE_SDL}" >&2
  exit 1
fi

# 2. Load or generate persistent 32-byte Ed25519 operator seed (chmod 600, never printed)
mkdir -p "$(dirname "${SEED_FILE}")"
chmod 700 "$(dirname "${SEED_FILE}")"

if [[ -n "${NEXUS_NODE_SEED_HEX:-}" ]]; then
  NODE_SEED_HEX="${NEXUS_NODE_SEED_HEX}"
elif [[ -f "${SEED_FILE}" ]]; then
  NODE_SEED_HEX="$(tr -d '[:space:]' < "${SEED_FILE}")"
  echo "[INFO] Loaded existing Ed25519 operator seed from ${SEED_FILE}"
else
  if command -v openssl >/dev/null 2>&1; then
    NODE_SEED_HEX="$(openssl rand -hex 32)"
  elif command -v node >/dev/null 2>&1; then
    NODE_SEED_HEX="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')"
  else
    echo "[ERROR] Neither openssl nor node is available to generate a secure Ed25519 seed." >&2
    exit 1
  fi
  umask 077
  printf '%s\n' "${NODE_SEED_HEX}" > "${SEED_FILE}"
  chmod 600 "${SEED_FILE}"
  echo "[INFO] Generated new 32-byte Ed25519 operator seed at ${SEED_FILE} (permissions 600)."
fi

if [[ ! "${NODE_SEED_HEX}" =~ ^[0-9a-fA-F]{64}$ ]]; then
  echo "[ERROR] Ed25519 seed must be exactly 64 hex characters." >&2
  exit 1
fi

# 3. Render temporary deployment SDL cleanly (cleaned up on exit)
RENDERED_SDL="$(mktemp "${TMPDIR:-/tmp}/nexus-akash-sdl.XXXXXX.yaml")"
trap 'rm -f "${RENDERED_SDL}"' EXIT

sed \
  -e "s|ghcr.io/xity4uu-a11y/nexus-node:v1.0.0|${NODE_IMAGE}|g" \
  -e "s|https://router.nexuslink.network|${ROUTER_URL}|g" \
  -e "s|NEXUS_NODE_REGION=eu-central|NEXUS_NODE_REGION=${GEO_REGION}|g" \
  -e "s|NEXUS_NODE_COUNTRY=DE|NEXUS_NODE_COUNTRY=${GEO_COUNTRY}|g" \
  -e "s|NEXUS_NODE_CITY=Frankfurt|NEXUS_NODE_CITY=${GEO_CITY}|g" \
  -e "s|NEXUS_NODE_LAT=50.1109|NEXUS_NODE_LAT=${GEO_LAT}|g" \
  -e "s|NEXUS_NODE_LON=8.6821|NEXUS_NODE_LON=${GEO_LON}|g" \
  -e "s|NEXUS_BOND_MICRO_USD=5000000000|NEXUS_BOND_MICRO_USD=${BOND_MICRO_USD}|g" \
  -e "s|__OPERATOR_EVM_WALLET__|${OPERATOR_WALLET}|g" \
  -e "s|__OPERATOR_ED25519_SEED_HEX__|${NODE_SEED_HEX}|g" \
  -e "/^deployment:/,\$ s|    global:|    ${PLACEMENT_KEY}:|" \
  "${TEMPLATE_SDL}" > "${RENDERED_SDL}"

echo "=============================================================================="
echo " Nexus Link DePIN — Akash Mainnet Node Deployment"
echo "------------------------------------------------------------------------------"
echo " Placement Profile : ${PLACEMENT_KEY} (${GEO_REGION} / ${GEO_CITY})"
echo " Router Endpoint   : ${ROUTER_URL}"
echo " Payout EVM Wallet : ${OPERATOR_WALLET}"
echo " Collateral Bond   : \$${BOND_USD} USDC (${BOND_MICRO_USD} micro-USDC)"
echo " Container Image   : ${NODE_IMAGE}"
echo "=============================================================================="

if [[ "${DRY_RUN}" == "true" ]]; then
  echo "[DRY-RUN] Rendered SDL preview (Ed25519 seed redacted):"
  sed "s|${NODE_SEED_HEX}|<REDACTED_64_HEX_SEED>|g" "${RENDERED_SDL}"
  echo "[DRY-RUN] Validation complete. Re-run without --dry-run to deploy to Akash mainnet."
  exit 0
fi

# 4. Verify Akash CLI (`provider-services`) and `jq`
for bin in provider-services jq; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "[ERROR] Required CLI '${bin}' not found in PATH." >&2
    echo "        Install Akash CLI: https://akash.network/docs/deployments/akash-cli/installation/" >&2
    exit 1
  fi
done

AKASH_ACCOUNT_ADDRESS="$(provider-services keys show "${AKASH_KEY_NAME}" -a --keyring-backend "${AKASH_KEYRING_BACKEND}")"
echo "[INFO] Akash Account: ${AKASH_ACCOUNT_ADDRESS}"

# 5. Ensure Akash mTLS client certificate is published on-chain
CERT_COUNT="$(provider-services query cert list --owner "${AKASH_ACCOUNT_ADDRESS}" --state valid --node "${AKASH_NODE}" -o json | jq '.certificates | length')"
if [[ "${CERT_COUNT}" == "0" ]]; then
  echo "[INFO] No active Akash mTLS certificate found — generating and publishing now..."
  provider-services tx cert generate client --from "${AKASH_KEY_NAME}" --keyring-backend "${AKASH_KEYRING_BACKEND}"
  provider-services tx cert publish client \
    --from "${AKASH_KEY_NAME}" \
    --chain-id "${AKASH_CHAIN_ID}" \
    --node "${AKASH_NODE}" \
    --keyring-backend "${AKASH_KEYRING_BACKEND}" \
    --gas-prices "${AKASH_GAS_PRICES}" \
    --gas auto --gas-adjustment 1.3 -y
fi

# 6. Create Akash Deployment & extract DSEQ
echo "[INFO] Submitting Akash deployment transaction (requires >= 0.5 AKT escrow deposit)..."
DEPLOY_TX="$(provider-services tx deployment create "${RENDERED_SDL}" \
  --from "${AKASH_KEY_NAME}" \
  --chain-id "${AKASH_CHAIN_ID}" \
  --node "${AKASH_NODE}" \
  --keyring-backend "${AKASH_KEYRING_BACKEND}" \
  --gas-prices "${AKASH_GAS_PRICES}" \
  --gas auto --gas-adjustment 1.3 -y -o json)"

TX_HASH="$(echo "${DEPLOY_TX}" | jq -r '.txhash')"
echo "[INFO] Broadcast TX: ${TX_HASH} — waiting 8s for block confirmation..."
sleep 8

DSEQ="$(provider-services query tx "${TX_HASH}" --node "${AKASH_NODE}" -o json | \
  jq -r '.logs[0].events[] | select(.type=="akash.v1" or .type=="deployment_created") | .attributes[] | select(.key=="dseq") | .value' | head -n 1)"

if [[ -z "${DSEQ}" || "${DSEQ}" == "null" ]]; then
  echo "[ERROR] Could not extract DSEQ from tx ${TX_HASH}. Check 'provider-services query deployment list --owner ${AKASH_ACCOUNT_ADDRESS}'." >&2
  exit 1
fi
echo "[INFO] Deployment created: DSEQ=${DSEQ}"

# 7. Poll audited Akash provider bids & select lowest price
echo "[INFO] Waiting 15s for decentralized Akash provider bids..."
sleep 15

BIDS_JSON="$(provider-services query market bid list \
  --owner "${AKASH_ACCOUNT_ADDRESS}" \
  --dseq "${DSEQ}" \
  --state open \
  --node "${AKASH_NODE}" -o json)"

SELECTED_PROVIDER="$(echo "${BIDS_JSON}" | jq -r '
  .bids
  | sort_by(.bid.price.amount | tonumber)
  | .[0].bid.bid_id.provider // empty
')"

if [[ -z "${SELECTED_PROVIDER}" ]]; then
  echo "[ERROR] No open bids received yet for DSEQ=${DSEQ}. Re-check bids or widen --region to 'global'." >&2
  exit 1
fi

SELECTED_PRICE="$(echo "${BIDS_JSON}" | jq -r --arg p "${SELECTED_PROVIDER}" '.bids[] | select(.bid.bid_id.provider==$p) | .bid.price.amount + .bid.price.denom' | head -n 1)"
echo "[INFO] Lowest audited provider bid: ${SELECTED_PROVIDER} (${SELECTED_PRICE}/block)"

# 8. Accept bid (create lease) and upload manifest
provider-services tx market lease create \
  --dseq "${DSEQ}" \
  --provider "${SELECTED_PROVIDER}" \
  --from "${AKASH_KEY_NAME}" \
  --chain-id "${AKASH_CHAIN_ID}" \
  --node "${AKASH_NODE}" \
  --keyring-backend "${AKASH_KEYRING_BACKEND}" \
  --gas-prices "${AKASH_GAS_PRICES}" \
  --gas auto --gas-adjustment 1.3 -y

sleep 6

echo "[INFO] Sending manifest to Akash provider ${SELECTED_PROVIDER}..."
provider-services send-manifest "${RENDERED_SDL}" \
  --dseq "${DSEQ}" \
  --provider "${SELECTED_PROVIDER}" \
  --from "${AKASH_KEY_NAME}" \
  --node "${AKASH_NODE}" \
  --keyring-backend "${AKASH_KEYRING_BACKEND}"

sleep 8

# 9. Retrieve live ingress URI
LEASE_STATUS="$(provider-services lease-status \
  --dseq "${DSEQ}" \
  --provider "${SELECTED_PROVIDER}" \
  --from "${AKASH_KEY_NAME}" \
  --node "${AKASH_NODE}" \
  --keyring-backend "${AKASH_KEYRING_BACKEND}")"

LIVE_URI="$(echo "${LEASE_STATUS}" | jq -r '.services["nexus-node"].uris[0] // empty')"

echo "=============================================================================="
echo " DEPLOYMENT LIVE ON AKASH MAINNET (100% AWS-FREE)"
echo "------------------------------------------------------------------------------"
echo " DSEQ              : ${DSEQ}"
echo " Akash Provider    : ${SELECTED_PROVIDER}"
echo " Public Node URI   : http://${LIVE_URI}"
echo " Health Check      : curl -s http://${LIVE_URI}/health"
echo " Router Discovery  : curl -s ${ROUTER_URL}/nodes"
echo "=============================================================================="
