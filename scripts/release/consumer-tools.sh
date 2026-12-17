#!/usr/bin/env bash
# Only used in read-only jobs. No lifecycle scripts or floating dependencies.
set -euo pipefail
root=$(mktemp -d "$RUNNER_TEMP/tools.XXXXXXXX")
fetch_tool() {
  local package=$1 version=$2 integrity=$3
  mkdir "$root/$package"
  curl -fsS "https://registry.npmjs.org/$package/-/$package-$version.tgz" -o "$root/tool.tgz"
  test "$(openssl dgst -sha512 -binary "$root/tool.tgz" | openssl base64 -A)" = "$integrity"
  tar xzf "$root/tool.tgz" -C "$root/$package"
}
fetch_tool pnpm 11.25.0 'XN6SW08HX3Jetx+64YpC/+eEUkeJ8ZthxzHLhyHsKKruFg4BqNWvT+2ypCzb8wDv4j2zVrDUoXtNY+EfirfJVg=='
mkdir "$root/bin"
ln -s "$root/pnpm/package/bin/pnpm.mjs" "$root/bin/pnpm"
test "$("$root/bin/pnpm" --version)" = 11.25.0
echo "$root/bin" >> "$GITHUB_PATH"
