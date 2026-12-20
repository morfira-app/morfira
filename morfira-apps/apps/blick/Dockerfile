# syntax=docker/dockerfile:1
# Service "Blick" (Apps ADR 0396): opens Morfira pages in a headless browser and measures what the
# build assistant otherwise never sees. The build context is the repo root (pnpm workspace):
#   docker build -f apps/blick/Dockerfile .
#
# WHAT IS IN IT: Node, playwright-core and `chromium-headless-shell` in exactly the version that
# playwright-core pins in the lockfile — no full Chromium, no other browsers (spike V1:
# shell 262 MB on disk instead of the 1.5–2 GB of the official Playwright image). The browser
# is rebuilt with every Morfira upgrade; it needs no update path of its own.
#
# Debian instead of Alpine: the headless shell needs glibc and the libraries below.
#
# WHY NOT `install --with-deps` (ADR 0397): that pulled in Xvfb including Mesa/LLVM (≈ 180 MB) and nine
# font packages for foreign scripts — image 1.19 GB. Worse: "WenQuanYi Zen Hei" asserted itself
# via its own fontconfig rule as `sans-serif`, so Blick measured Latin text in
# a Chinese font. The list below is Playwright's own `chromium` list for Debian 12
# (nativeDeps, playwright-core 1.61) plus fontconfig and exactly two fonts: Liberation (the
# metrics of Arial/Helvetica, close to what Windows and macOS show) and Emoji.

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS deps
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/blick/package.json apps/blick/
RUN pnpm install --frozen-lockfile --filter @morfira/blick...

FROM deps AS build
COPY apps/blick apps/blick
RUN pnpm --filter @morfira/blick build \
  && pnpm deploy --legacy --filter @morfira/blick --prod /out

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runtime
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    HOME=/tmp
WORKDIR /app
COPY --from=build /out .
COPY apps/blick/fonts-local.conf /etc/fonts/local.conf
# As root (apt), and never again afterwards: system libraries, browser, package lists removed. The guard for
# the list is the smoke test at build time: if a library is missing, the shell does not start and the build
# aborts instead of shipping a service that fails on every Blick.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 libdbus-1-3 \
       libdrm2 libgbm1 libglib2.0-0 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 \
       libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
       libfontconfig1 libfreetype6 fonts-liberation fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/* \
  && node node_modules/playwright-core/cli.js install chromium-headless-shell \
  && node -e "require('playwright-core').chromium.launch({channel:'chromium-headless-shell'}).then(async(b)=>{const p=await b.newPage();await p.setContent('<p>Grüße</p>');await b.close()})" \
  && for f in sans-serif system-ui; do fc-match "$f" | grep -q 'Liberation Sans' || exit 1; done
USER node
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --retries=3 --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:8090/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
