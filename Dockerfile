# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:24.16.0-bookworm-slim
ARG CADDY_IMAGE=caddy:2-alpine

FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY worker/package.json worker/package.json
COPY web/package.json web/package.json
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund \
      --fetch-retries=5 \
      --fetch-retry-factor=2 \
      --fetch-retry-mintimeout=20000 \
      --fetch-retry-maxtimeout=120000

FROM dependencies AS build
COPY tsconfig.json ./
COPY shared ./shared
COPY api ./api
COPY worker ./worker
COPY web ./web
# Workspace commands avoid the Windows npm.cmd wrappers in the root scripts.
RUN npm run build:docker --workspace web \
    && npm run build --workspace api \
    && npm run build --workspace worker

FROM dependencies AS tools
COPY shared ./shared
COPY scripts/migrate.ts ./scripts/migrate.ts
COPY db/migrations ./db/migrations
USER node
CMD ["node", "node_modules/tsx/dist/cli.mjs", "scripts/migrate.ts"]

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    TZ=Asia/Shanghai \
    API_HOST=0.0.0.0 \
    API_PORT=8790 \
    BUSINESS_DATA_DIR=/app/data
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/api/assets ./api/assets
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8790
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.API_PORT+'/readyz',{signal:AbortSignal.timeout(4000)}).then(async r=>{if(!r.ok||(await r.json()).status!=='ready')process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/api/src/index.js"]

FROM ${CADDY_IMAGE} AS web
COPY --from=build /app/web/dist /srv
COPY deploy/docker/Caddyfile /etc/caddy/Caddyfile
EXPOSE 8080
