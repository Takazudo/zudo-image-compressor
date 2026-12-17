#!/usr/bin/env bash
# Read-only candidate rehearsal from docs/ in Workers Builds. No deploy.
set -euo pipefail
: "${WORKERS_CI_BUILD_UUID:?}"
test "${WORKERS_CI:-}" = 1
test "${WORKERS_CI_BRANCH:-}" = main
test "${WORKERS_CI_COMMIT_SHA:-}" = "$(git rev-parse HEAD)"
export RUNNER_TEMP="$(mktemp -d)"
npm ci --ignore-scripts
npm run build
npm run check:prebuilt
node scripts/prebuilt.js > "$RUNNER_TEMP/SHA256SUMS"
bash scripts/handoff.sh
node scripts/admit.js "$RUNNER_TEMP/docs-handoff/production.tar.gz"
