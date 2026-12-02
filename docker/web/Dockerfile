# syntax=docker/dockerfile:1

# Контекст сборки — корень репозитория:
#   docker build -f docker/web/Dockerfile -t lampa-web .
# Список файлов, попадающих в контекст, задан в docker/web/Dockerfile.dockerignore

# ---------- build: собираем статику (на платформе сборщика, результат не зависит от архитектуры)
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /src

# package-lock.json в upstream игнорируется git'ом, поэтому npm install, а не npm ci
COPY package.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm install --no-audit --no-fund

COPY src ./src
COPY public ./public
COPY index ./index
COPY docker/web/build.js ./docker/web/build.js

RUN node docker/web/build.js /out

# ---------- runtime: nginx без root (слушает 8080, uid 101)
FROM nginxinc/nginx-unprivileged:1.28-alpine AS runtime

# Шаблон при старте рендерится в /etc/nginx/conf.d/default.conf (перезаписывает стандартный).
# Без --link: он пересоздаёт родительские каталоги как root:root, и uid 101 теряет право
# записи в /etc/nginx/conf.d — envsubst не может сгенерировать конфиг.
COPY docker/web/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --chmod=755 docker/web/40-lampa-config.sh /docker-entrypoint.d/40-lampa-config.sh
COPY --link --from=build /out /usr/share/nginx/html

# Значения по умолчанию (переопределяются в docker-compose / docker run -e)
ENV LAMPA_TMDB_PROXY=true \
    LAMPA_TMDB_PROXY_URL= \
    LAMPA_TMDB_PROXY_LOCK=true \
    LAMPA_TORRENTS_UNLOCK=true \
    TMDB_PROXY_UPSTREAM=tmdb-proxy:8080 \
    NGINX_RESOLVER=127.0.0.11 \
    TMDB_IMAGE_CACHE_SIZE=1g \
    TMDB_API_CACHE_TTL=30m \
    TMDB_API_CACHE_SIZE=200m

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/index.html || exit 1
