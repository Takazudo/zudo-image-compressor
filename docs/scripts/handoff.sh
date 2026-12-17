#!/usr/bin/env bash
set -euo pipefail
out="${RUNNER_TEMP:?}/docs-handoff"
mkdir "$out"
cp "$RUNNER_TEMP/SHA256SUMS" "$out/"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 --mode='u=rwX,go=rX' \
  -czf "$out/production.tar.gz" .cloudflare/output/v1

# Verify the actual archive, including membership, before retaining it.
check=$(mktemp -d "$RUNNER_TEMP/docs-check.XXXXXXXX")
tar -xzf "$out/production.tar.gz" -C "$check"
(
  cd "$check"
  find .cloudflare/output/v1 -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | cmp - "$out/SHA256SUMS"
)
{
  echo "Source $(git rev-parse HEAD)"
  echo "Tree $(git rev-parse 'HEAD^{tree}')"
  echo "Docs $(git rev-parse HEAD:docs)"
  echo "Run ${GITHUB_RUN_ID:-local} attempt ${GITHUB_RUN_ATTEMPT:-local}"
  sha256sum package-lock.json cloudflare.config.ts .cloudflare/output/v1/workers/default/worker.config.json
  cd "$out"
  wc -l SHA256SUMS
  wc -c production.tar.gz
  sha256sum production.tar.gz SHA256SUMS
} | tee "$out/receipt.txt"
