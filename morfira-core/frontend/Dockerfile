# Morfira Core Frontend — Vite build, served through unprivileged Nginx.
# Build context: repo root
#   docker build -f frontend/Dockerfile -t morfira-core-frontend .

FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS builder
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stable branch, pinned to the multi-arch index. Since 1.30.6 the image is published under
# `nginx/nginx-unprivileged`; `nginxinc/…` is the old location and no longer gets versions
# (README of nginx/docker-nginx-unprivileged). When bumping, swap tag AND digest
# (`docker buildx imagetools inspect nginx/nginx-unprivileged:<version>-alpine`).
FROM nginx/nginx-unprivileged:1.30.8-alpine@sha256:6d0c064fead7c19190cfaefb10a39281936be40cf2420da36596c74b4ebd82fd
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
# Under `/core/`, because the build writes its asset addresses there (vite.config.ts → base).
COPY --from=builder /app/dist /usr/share/nginx/html/core
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD \
    wget -q -O /dev/null http://127.0.0.1:8080/core/ || exit 1
