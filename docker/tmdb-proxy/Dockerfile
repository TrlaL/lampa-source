# syntax=docker/dockerfile:1

# Контекст сборки — docker/tmdb-proxy:
#   docker build -t lampa-tmdb-proxy docker/tmdb-proxy

# ---------- deps: зависимости чистый JS, ставим на платформе сборщика
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
RUN --mount=type=bind,source=package.json,target=package.json \
    --mount=type=cache,target=/root/.npm \
    npm install --omit=dev --no-audit --no-fund --no-package-lock

# ---------- runtime
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080

COPY --link --from=deps /app/node_modules ./node_modules
COPY --link package.json server.js ./

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1

ENTRYPOINT ["node", "server.js"]
