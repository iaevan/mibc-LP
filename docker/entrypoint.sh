#!/bin/sh
# Installs packages into the node_modules volume on the first run, and again
# whenever package-lock.json changes, then runs the requested command.
set -e

stamp=node_modules/.mibc-lock-hash
want="$(sha256sum package-lock.json | cut -d ' ' -f 1)"

if [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$want" ]; then
  echo "mibc: installing packages from package-lock.json (first run or the packages changed)"
  npm ci --no-audit --no-fund
  echo "$want" > "$stamp"
fi

exec "$@"
