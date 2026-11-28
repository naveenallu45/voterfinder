#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Ensure macOS Prisma engine filename exists
if [[ -f node_modules/.prisma/client/libquery-engine && ! -f node_modules/.prisma/client/libquery_engine-darwin-arm64.dylib.node ]]; then
  cp node_modules/.prisma/client/libquery-engine \
     node_modules/.prisma/client/libquery_engine-darwin-arm64.dylib.node
  chmod +x node_modules/.prisma/client/libquery_engine-darwin-arm64.dylib.node
fi

if [[ ! -f .env ]]; then
  echo "Missing .env — create .env and set DATABASE_URL"
  exit 1
fi

# shellcheck disable=SC1091
set -a && source .env && set +a

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL must be set in .env"
  exit 1
fi

echo "Using database host: $(node -e 'const u=new URL(process.env.DATABASE_URL); console.log(u.hostname)')"

retry() {
  local tries=$1
  shift
  local n=1
  until "$@"; do
    if (( n >= tries )); then
      return 1
    fi
    echo "Attempt $n failed (Neon may be waking). Retrying in 8s..."
    sleep 8
    n=$((n + 1))
  done
}

echo "Enabling pgvector..."
retry 6 ./node_modules/.bin/prisma db execute --schema prisma/schema.prisma --stdin <<'SQL'
CREATE EXTENSION IF NOT EXISTS vector;
SQL

echo "Applying migrations..."
retry 6 ./node_modules/.bin/prisma migrate deploy

echo "Generating Prisma client..."
./node_modules/.bin/prisma generate || true

if [[ -f node_modules/.prisma/client/libquery-engine && ! -f node_modules/.prisma/client/libquery_engine-darwin-arm64.dylib.node ]]; then
  cp node_modules/.prisma/client/libquery-engine \
     node_modules/.prisma/client/libquery_engine-darwin-arm64.dylib.node
fi

echo "Done. Restart npm run dev."
