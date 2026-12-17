#!/usr/bin/env bash
set -euo pipefail
test "$(node -v)" = v24.19.0
root=$(mktemp -d "$RUNNER_TEMP/cli.XXXXXXXX")
curl -fsS https://registry.npmjs.org/npm/-/npm-11.21.3.tgz -o "$root/npm.tgz"
test "$(openssl dgst -sha512 -binary "$root/npm.tgz" | openssl base64 -A)" = '5Cf+jE+XctbhH/zjOOqXC+ity7eec/Tkk4Ql38tf6w+1htp2wYPHmE4c1R1Es3DY227Ac14+SLrlYJwkBicbTg=='
tar xzf "$root/npm.tgz" -C "$root"
mkdir "$root/bin"
ln -s "$root/package/bin/npm-cli.js" "$root/bin/npm"
test "$("$root/bin/npm" -v)" = 11.21.3
echo "$root/bin" >> "$GITHUB_PATH"
