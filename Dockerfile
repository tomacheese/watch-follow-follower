FROM ghcr.io/pnpm/pnpm:12.24.0 AS pnpm

FROM node:26-slim AS runner

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME/bin:$PATH"

# hadolint ignore=DL3008
RUN apt-get update && \
  apt-get install -y --no-install-recommends tzdata ca-certificates && \
  cp /usr/share/zoneinfo/Asia/Tokyo /etc/localtime && \
  echo "Asia/Tokyo" > /etc/timezone && \
  rm -rf /var/lib/apt/lists/*

COPY --from=pnpm /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm

WORKDIR /app

COPY pnpm-lock.yaml package.json tsconfig.json pnpm-workspace.yaml ./

RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch

COPY src src
COPY entrypoint.sh ./

RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --offline
RUN chmod +x entrypoint.sh

ENV NODE_ENV=production
ENV CONFIG_PATH=/data/config.json
ENV OUTPUT_DIR=/data
ENV COOKIE_CACHE_PATH=/data/twitter-cookies.json
ENV LOG_DIR=/data/logs

ENTRYPOINT [ "/app/entrypoint.sh" ]
