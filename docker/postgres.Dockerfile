FROM postgres:16-alpine
ARG ALPINE_MIRROR_HOST=""
ARG PGVECTOR_VERSION="0.8.7"

RUN if [ -n "$ALPINE_MIRROR_HOST" ]; then sed -i "s/dl-cdn.alpinelinux.org/${ALPINE_MIRROR_HOST}/g" /etc/apk/repositories; fi \
    && apk add --no-cache --virtual .pgvector-build build-base curl tar ca-certificates \
    && curl -fsSL "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz" -o /tmp/pgvector.tar.gz \
    && mkdir -p /tmp/pgvector-src \
    && tar -xzf /tmp/pgvector.tar.gz -C /tmp/pgvector-src --strip-components=1 \
    && cd /tmp/pgvector-src \
    && make OPTFLAGS="" with_llvm=no \
    && make with_llvm=no install \
    && cd / \
    && rm -rf /tmp/pgvector.tar.gz /tmp/pgvector-src \
    && apk del .pgvector-build
