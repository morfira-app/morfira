# syntax=docker/dockerfile:1
# Backend image (G8). The build context is the repo root (pnpm workspace):
#   docker build -f apps/backend/Dockerfile .
# Stages: deps (workspace install) → build (tsc + pnpm deploy) → runtime (slim, non-root).
# docker-compose.prod.yml also uses the `build` stage as the migrations runner
# (`pnpm db:migrate` needs tsx + db/, and both live only there).

# Pin the Alpine branch (`alpine3.24`), not `node:22-alpine`: the moving tag jumped to Alpine 3.25 on
# 2026-12-05, which no longer has `postgresql16-client` — every build broke, including a stranger's.
# Node patches still arrive through the tag; the branch is raised deliberately, together with the
# client (guard: scripts/check-compose-haertung.sh, rule 3 b).
FROM node:22-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75 AS deps
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/backend/package.json apps/backend/
COPY packages/types/package.json packages/types/
COPY packages/token-resolver/package.json packages/token-resolver/
COPY packages/zod-schemas/package.json packages/zod-schemas/
COPY packages/report-renderer/package.json packages/report-renderer/
# Since Apps ADR 0444 (final round R6), builder-shared itself depends on zod-schemas — its manifest
# belongs in the install step, otherwise pnpm does not know the edge there.
COPY packages/builder-shared/package.json packages/builder-shared/
RUN pnpm install --frozen-lockfile --filter @morfira/backend...

FROM deps AS build
COPY packages packages
COPY apps/backend apps/backend
COPY db db
# The help documents are shipped content, not developer extras: `db/migrate.ts` replays them into
# `app.help_doc` at the end of every migration run (ADR 0060). Without them in the image the seed found
# nothing in the container — until 2026-08-16 every instance therefore kept the help of its first install.
COPY docs/help docs/help
# --legacy: the workspace uses no injected dependencies (pnpm ≥10 otherwise requires an opt-in)
RUN pnpm --filter @morfira/backend... build \
  && pnpm deploy --legacy --filter @morfira/backend --prod /out

FROM node:22-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75 AS runtime
ENV NODE_ENV=production
# qpdf: optional repair fallback for damaged scanner PDFs (services/ai/pdf-raster.ts).
# If it is missing, rasterization skips the repair step (graceful degradation).
# postgresql16-client: pg_dump for the backup scheduler (ADR 0046) — client major = server (PG16).
RUN apk add --no-cache qpdf postgresql16-client
WORKDIR /app
COPY --from=build /out .
# Storage for server resources (R5) + backups (ADR 0046) — ownership before the USER switch,
# so that the named volumes in compose are mounted writable.
RUN mkdir -p /data/resources /data/backups && chown -R node:node /data/resources /data/backups
# Morfira's built-in parts travel in the image (ADR 0451): at startup the backend reconciles Core
# administration and Knowledge with these bundles — create what is missing, raise what differs. Read at
# runtime, never imported; root owns the file, the service only reads. The paths are in
# `BESTANDTEILE` (@morfira/zod-schemas). Guard: bestandteile-auslieferung.test.ts.
COPY bundles/core-console/core-console.json /app/bundles/core-console/
COPY bundles/wissen/wissen.json /app/bundles/wissen/
ENV BESTANDTEILE_DIR=/app/bundles
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --retries=5 --start-period=10s \
  CMD wget -q -O /dev/null http://127.0.0.1:3001/api/health || exit 1
CMD ["node", "dist/index.js"]
