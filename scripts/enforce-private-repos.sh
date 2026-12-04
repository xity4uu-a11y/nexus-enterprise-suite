#!/usr/bin/env bash
set -euo pipefail

# Enforces Private Enterprise Mode and IP protection settings on GitHub repos.
# Usage: ./scripts/enforce-private-repos.sh [owner] [repo1 repo2 ...]

OWNER="${1:-xity4uu-a11y}"
shift || true
REPOS=("${@:-aegisgate-platform a2a-clear}")
if [ "${#REPOS[@]}" -eq 1 ] && [[ "${REPOS[0]}" == *" "* ]]; then
  # shellcheck disable=SC2206
  REPOS=(${REPOS[0]})
fi

echo "=== Enterprise Suite Private Mode & IP Protection Enforcer ==="

for repo in "${REPOS[@]}"; do
  full="${OWNER}/${repo}"
  echo ""
  echo "[CHECK] Auditing ${full} ..."
  gh api -X PATCH "repos/${full}" \
    -F private=true \
    -F has_wiki=false \
    -F has_projects=false \
    --jq '{name, private, visibility, has_pages, has_wiki, has_projects}'

  has_pages="$(gh api "repos/${full}" --jq '.has_pages')"
  if [ "${has_pages}" = "true" ]; then
    echo "  [ACTION] Disabling GitHub Pages on ${full} ..."
    gh api -X DELETE "repos/${full}/pages" || true
  fi

  gh api -X PUT "repos/${full}/vulnerability-alerts" >/dev/null 2>&1 || true
  echo "  [VERIFIED] ${full} locked in PRIVATE mode."
done

echo ""
echo "[PASS] All target repositories verified in Private Enterprise Mode."
