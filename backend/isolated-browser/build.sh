#!/bin/sh
set -eu
here="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
root="$(CDPATH= cd -- "$here/../.." && pwd)"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT HUP INT TERM
check="$(cd "$root" && node -p "require('playwright/package.json').version")"
[ "$check" = 1.61.0 ] || { echo "Install WrightTest's locked Playwright 1.61.0 first." >&2; exit 1; }
for name in playwright playwright-core; do
  mkdir "$stage/$name"
  (cd "$root/node_modules/$name" && tar --exclude=.local-browsers -cf - .) | (cd "$stage/$name" && tar -xf -)
done
cp "$here/Dockerfile" "$here/browser.cjs" "$here/proxy.cjs" "$here/relay.cjs" "$here/tls-authority.cjs" "$here/sandbox-check.cjs" "$stage/"
docker build --network=none --tag wrighttest-isolated-browser:1.61.0-v2 "$stage"
