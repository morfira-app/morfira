#!/usr/bin/env bash
# Release: Quality-Gates fahren, OpenAPI exportieren, Docker-Images bauen.
# Usage: scripts/release.sh <version>   (z. B. scripts/release.sh 0.1.0)
set -euo pipefail

VERSION="${1:?Usage: scripts/release.sh <version>}"
cd "$(dirname "$0")/.."

echo "== Backend-Gates =="
(cd backend && uv run ruff check . ../plugins && uv run pytest -q)

echo "== Frontend-Gates =="
(cd frontend && npm run lint && npm run test)

echo "== OpenAPI-Export =="
(cd backend && uv run python scripts/export_openapi.py)

echo "== Docker-Images bauen =="
docker build -f backend/Dockerfile -t "morfira-core-backend:${VERSION}" -t morfira-core-backend:latest .
docker build -f frontend/Dockerfile -t "morfira-core-frontend:${VERSION}" -t morfira-core-frontend:latest .

echo "Release ${VERSION} gebaut. Start: docker compose -f docker-compose.prod.yml up -d"
