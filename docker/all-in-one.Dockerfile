# syntax=docker/dockerfile:1.7
FROM node:22.22.2-alpine AS dependencies
ENV NODE_OPTIONS="--max_old_space_size=7168"
ENV CI=1
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV npm_config_playwright_skip_browser_download=true
ENV npm_config_devdir=/tmp/node-gyp
ARG ALPINE_MIRROR_HOST=""
WORKDIR /app

RUN if [ -n "$ALPINE_MIRROR_HOST" ]; then sed -i "s/dl-cdn.alpinelinux.org/${ALPINE_MIRROR_HOST}/g" /etc/apk/repositories; fi \
    && apk add --no-cache --update bash git python3 py3-pip make g++ tzdata wget unzip curl nss-tools libwebp-tools libc6-compat \
    && cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo "Asia/Shanghai" > /etc/timezone \
    && apk del tzdata \
    && corepack enable \
    && corepack prepare pnpm@10.33.0 --activate \
    && pnpm config set network-timeout 600000 -g \
    && pnpm config set registry https://registry.npmmirror.com -g \
    && pnpm config set fetch-retries 20 -g \
    && pnpm config set fetch-timeout 600000 -g

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY patches ./patches
COPY packages/style-engine/package.json ./packages/style-engine/
COPY packages/markdown-plugins/package.json ./packages/markdown-plugins/
COPY packages/server/package.json ./packages/server/
COPY packages/website/package.json ./packages/website/
COPY packages/admin/package.json ./packages/admin/
COPY packages/cli/package.json ./packages/cli/
COPY packages/mcp/package.json ./packages/mcp/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

FROM dependencies AS source
COPY . ./

FROM source AS builder
# No API server runs during the image build. Point next build at an address that
# always refuses connections: with `--network host` (BUILD_PROXY releases) the
# default localhost:3000 may reach an unrelated service on the build host.
# Server-side env is read at runtime, so this value is not baked into the image.
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm --filter @vanblog/style-engine build \
    && pnpm --filter @vanblog/markdown-plugins build \
    && pnpm --filter @vanblog/server build \
    && VAN_BLOG_SERVER_URL=http://127.0.0.1:1 pnpm build:website \
    && pnpm build:admin \
    && pnpm deploy --legacy --filter @vanblog/server --prod /prod/server

FROM node:22.22.2-alpine AS pgvector-builder
ARG ALPINE_MIRROR_HOST=""
ARG PGVECTOR_VERSION="0.8.7"

RUN if [ -n "$ALPINE_MIRROR_HOST" ]; then sed -i "s/dl-cdn.alpinelinux.org/${ALPINE_MIRROR_HOST}/g" /etc/apk/repositories; fi \
    && apk add --no-cache build-base curl tar ca-certificates postgresql16 postgresql16-dev \
    && curl -fsSL "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz" -o /tmp/pgvector.tar.gz \
    && mkdir -p /tmp/pgvector-src \
    && tar -xzf /tmp/pgvector.tar.gz -C /tmp/pgvector-src --strip-components=1 \
    && cd /tmp/pgvector-src \
    && make OPTFLAGS="" with_llvm=no PG_CONFIG=/usr/libexec/postgresql16/pg_config \
    && make with_llvm=no PG_CONFIG=/usr/libexec/postgresql16/pg_config DESTDIR=/pgvector-out install \
    && cd / \
    && rm -rf /tmp/pgvector.tar.gz /tmp/pgvector-src

FROM node:22.22.2-alpine AS runner
WORKDIR /app
ARG ALPINE_MIRROR_HOST=""
ARG VANBLOG_IMAGE_NAME="vanblog-all-in-one"
ARG VANBLOG_IMAGE_VERSION="dev"
ARG VANBLOG_IMAGE_ID="local"
LABEL org.opencontainers.image.title="${VANBLOG_IMAGE_NAME}" \
      org.opencontainers.image.version="${VANBLOG_IMAGE_VERSION}" \
      org.opencontainers.image.revision="${VANBLOG_IMAGE_ID}" \
      io.vanblog.image.name="${VANBLOG_IMAGE_NAME}" \
      io.vanblog.image.version="${VANBLOG_IMAGE_VERSION}" \
      io.vanblog.image.id="${VANBLOG_IMAGE_ID}"

RUN if [ -n "$ALPINE_MIRROR_HOST" ]; then sed -i "s/dl-cdn.alpinelinux.org/${ALPINE_MIRROR_HOST}/g" /etc/apk/repositories; fi \
    && apk add --no-cache --update bash curl wget nginx caddy redis postgresql16 postgresql16-client postgresql16-contrib su-exec tzdata libwebp-tools \
    && cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo "Asia/Shanghai" > /etc/timezone \
    && apk del tzdata \
    && addgroup -S -g 10001 vanblog \
    && adduser -S -D -H -u 10001 -G vanblog vanblog \
    && mkdir -p /run/nginx /var/run/postgresql /data/redis /var/lib/postgresql/data /app/static /var/log /home/vanblog/.config/aliyunpan \
    && chown -R postgres:postgres /var/lib/postgresql /var/run/postgresql \
    && chown -R vanblog:vanblog /app/static /var/log /home/vanblog

COPY --from=pgvector-builder /pgvector-out/ /
COPY --from=builder /prod/server/ /app/server/
COPY --from=builder /app/packages/server/dist /app/server/dist
COPY --from=builder /app/packages/website/.next/standalone/ /app/website/
COPY --from=builder /app/packages/website/next.config.js /app/website/packages/website/next.config.js
COPY --from=builder /app/packages/website/public /app/website/packages/website/public
COPY --from=builder /app/packages/website/package.json /app/website/packages/website/package.json
COPY --from=builder /app/packages/website/.next/static /app/website/packages/website/.next/static
COPY --from=builder /app/packages/admin/dist /usr/share/nginx/html/admin

COPY docker/shared/ensure-shared-secret.cjs /app/ensure-shared-secret.cjs
COPY docker/server/entrypoint.sh /app/server/entrypoint.sh
COPY docker/website/entrypoint.sh /app/website/entrypoint.sh
COPY docker/website/control-auth.cjs /app/website/control-auth.cjs
COPY docker/website/runner.cjs /app/website/runner.cjs
COPY packages/admin/default.conf /etc/nginx/http.d/default.conf
COPY docker/all-in-one/Caddyfile /etc/caddy/Caddyfile
COPY docker/all-in-one/entrypoint.sh /usr/local/bin/vanblog-all-in-one-entrypoint
COPY docker/all-in-one/healthcheck.sh /usr/local/bin/vanblog-all-in-one-healthcheck
RUN chmod +x \
      /app/server/entrypoint.sh \
      /app/website/entrypoint.sh \
      /usr/local/bin/vanblog-all-in-one-entrypoint \
      /usr/local/bin/vanblog-all-in-one-healthcheck \
    && chown -R vanblog:vanblog /app/server /app/website /app/ensure-shared-secret.cjs

ENV NODE_ENV=production
ENV POSTGRES_PORT=5432
ENV POSTGRES_DB=vanblog
ENV POSTGRES_USER=postgres
ENV POSTGRES_PASSWORD=""
# Leave memory tuning empty by default so entrypoint.sh auto-sizes PostgreSQL
# and Redis to the container memory limit while honoring explicit overrides.
ENV POSTGRES_SHARED_BUFFERS=""
ENV POSTGRES_WORK_MEM=""
ENV POSTGRES_MAINTENANCE_WORK_MEM=""
ENV POSTGRES_EFFECTIVE_CACHE_SIZE=""
ENV POSTGRES_MAX_CONNECTIONS=""
ENV POSTGRES_CHECKPOINT_TIMEOUT=15min
ENV POSTGRES_MAX_WAL_SIZE=""
ENV PGDATA=/var/lib/postgresql/data
ENV VANBLOG_REDIS_DIR=/data/redis
ENV REDIS_SAVE_POLICY="900 1 300 10 60 10000"
ENV REDIS_APPENDONLY=yes
ENV REDIS_PASSWORD=""
ENV REDIS_MAXMEMORY=""
ENV REDIS_MAXMEMORY_POLICY=allkeys-lru
ENV VAN_BLOG_CADDY_MANAGE_HTTPS=false
ENV VAN_BLOG_DEBUG_SUPER_TOKEN=""
ENV VAN_BLOG_CLOUDFLARE_API_TOKEN=""
ENV VAN_BLOG_CLOUDFLARE_ZONE_ID=""
ENV VANBLOG_ISR_TOKEN=""
ENV VANBLOG_CADDY_API_URL="http://127.0.0.1:2019"
ENV VANBLOG_WEBSITE_CONTROL_URL="http://127.0.0.1:3011"
ENV VANBLOG_WEBSITE_ISR_BASE="http://127.0.0.1:3001/api/revalidate?path="
ENV VAN_BLOG_SERVER_URL="http://127.0.0.1:3000"
ENV VAN_BLOG_REVALIDATE=false
ENV VAN_BLOG_ALLOW_DOMAINS="pic.mereith.com"
ENV PORT=3001
ENV WEBSITE_CONTROL_PORT=3011
ENV VANBLOG_SHARED_SECRET=""
ENV EMAIL="someone@example.com"

VOLUME /app/static
VOLUME /var/log
VOLUME /home/vanblog/.config/aliyunpan
VOLUME /root/.config/caddy
VOLUME /root/.local/share/caddy
VOLUME /var/lib/postgresql/data
VOLUME /data/redis

EXPOSE 80
HEALTHCHECK --interval=15s --timeout=10s --retries=10 --start-period=40s CMD ["/usr/local/bin/vanblog-all-in-one-healthcheck"]
CMD ["/usr/local/bin/vanblog-all-in-one-entrypoint"]
