# syntax=docker/dockerfile:1
# Frontend image (G8). The build context is the repo root (pnpm workspace):
#   docker build -f apps/frontend/Dockerfile .
# Vite build → static nginx (SPA fallback + /api proxy to the backend, SSE-capable).

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/frontend/package.json apps/frontend/
COPY packages/types/package.json packages/types/
COPY packages/token-resolver/package.json packages/token-resolver/
COPY packages/zod-schemas/package.json packages/zod-schemas/
COPY packages/report-renderer/package.json packages/report-renderer/
# builder-shared has itself depended on zod-schemas since Apps ADR 0444 (final round R6) — its
# manifest belongs in the install step, otherwise pnpm does not know the edge there.
COPY packages/builder-shared/package.json packages/builder-shared/
RUN pnpm install --frozen-lockfile --filter @morfira/frontend...
COPY packages packages
COPY apps/frontend apps/frontend
RUN pnpm --filter @morfira/frontend... build

# Stable branch, pinned to the multi-arch index: the tag alone moved with every rebuild, and
# 1.27 had been standing still since April 2025. When bumping, swap tag AND digest
# (`docker buildx imagetools inspect nginx:<version>-alpine`).
FROM nginx:1.30.8-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/frontend/dist /usr/share/nginx/html
EXPOSE 80
