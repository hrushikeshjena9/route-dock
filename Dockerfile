# syntax=docker/dockerfile:1
# Targets: migrate (runs once and exits), server, web.

FROM node:24-trixie-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/crypto/package.json packages/crypto/
COPY packages/db/package.json packages/db/
COPY packages/harnesses/package.json packages/harnesses/
COPY packages/mock-providers/package.json packages/mock-providers/
COPY packages/providers/package.json packages/providers/
COPY packages/registry/package.json packages/registry/

FROM manifests AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm ci
COPY . .
RUN npm run build

FROM build AS migrate
USER node
CMD ["npm", "run", "db:migrate"]

# Only what the server needs at run time. Our own packages are already part of its bundle.
FROM manifests AS server-modules
RUN npm ci --omit=dev --omit=peer --omit=optional --workspace @routedock/server

FROM node:24-trixie-slim AS server
WORKDIR /app
ENV NODE_ENV=production ROUTEDOCK_HOST=0.0.0.0 ROUTEDOCK_CATALOG_DIR=/app/catalog/providers
COPY --from=server-modules /app/node_modules ./node_modules
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/catalog ./catalog
USER node
EXPOSE 4100
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:4100/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "apps/server/dist/main.mjs"]

FROM node:24-trixie-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3100
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:3100/icon.svg').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]
