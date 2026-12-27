# syntax=docker/dockerfile:1
# Three production targets: app, worker and migrate (see docker-compose.yaml)
# Multi-stage build for optimized production image

# ===================================================================
# Stage 1: Dependencies
# ===================================================================
FROM node:22-alpine AS deps
WORKDIR /app

# Enable pnpm via corepack (version pinned by packageManager field in package.json)
RUN corepack enable pnpm

# Install dependencies based on package files
# pnpm-workspace.yaml carries the allowBuilds config - required so native deps
# like @prisma/engines and sharp are permitted to run their install scripts
# during `pnpm install`. Without it those scripts are silently skipped.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Copy prisma schema (needed for postinstall prisma generate)
COPY prisma/schema.prisma ./prisma/schema.prisma

# Keep downloaded packages across lockfile changes; the store is not an image layer.
RUN --mount=type=cache,id=sinal-pnpm,target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store

# ===================================================================
# Stage 2: Builder
# ===================================================================
# Inherit dependency layers instead of copying the entire node_modules tree.
FROM deps AS builder

# Placeholder so `prisma generate` and `next build` can load their config. No
# database is contacted during the build; the real URL arrives at runtime.
ARG DATABASE_URL=postgresql://build:[REDACTED]@localhost:5432/build?schema=public

# Copy application code
COPY . .

# Set environment to production for optimal build
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL=$DATABASE_URL

# Build Next.js application
RUN --mount=type=cache,id=sinal-next,target=/app/.next/cache,sharing=locked \
    pnpm run build

# Bundle tools as CommonJS: bull-board resolves its UI package at runtime.
FROM builder AS worker-bundle
RUN pnpm run build:worker && \
    mkdir -p /bull-board-ui && \
    cp -rL "$(dirname "$(find node_modules/.pnpm -path '*/node_modules/@bull-board/ui/package.json' | head -1)")/." /bull-board-ui/

FROM node:22-alpine AS runtime
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs && chown nextjs:nodejs /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Independent locked CLI install; migration builds never compile Next.js.
FROM runtime AS migrate
COPY deployment/migrate/package.json deployment/migrate/package-lock.json ./
RUN --mount=type=cache,id=sinal-migrate-npm,target=/root/.npm \
    npm ci --omit=dev --no-audit --no-fund
COPY --chown=nextjs:nodejs prisma ./prisma
COPY --chown=nextjs:nodejs prisma.config.ts ./prisma.config.ts
USER nextjs
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# Prisma is supplied by Next's standalone trace; packaging smoke checks this coupling.
FROM runtime AS worker
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone/node_modules ./node_modules
COPY --from=worker-bundle --chown=nextjs:nodejs /bull-board-ui ./node_modules/@bull-board/ui
COPY --from=worker-bundle --chown=nextjs:nodejs /app/dist ./dist
USER nextjs
CMD ["node", "dist/campaign-worker.cjs"]

# Last target is the default for plain docker build.
FROM runtime AS app
# Bind to all interfaces. Next's standalone server.js uses $HOSTNAME as its bind
# address, and Docker sets that to the container ID - which resolves to the eth0
# address only, leaving loopback refused and the HEALTHCHECK below unable to connect.
ENV HOSTNAME=0.0.0.0


COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3000
# Health check
# Addressed as 127.0.0.1 rather than localhost: /etc/hosts maps localhost to ::1
# as well, and wget tries the IPv6 address first, where the server does not listen.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget --spider -q http://127.0.0.1:3000/api/health || exit 1


CMD ["node", "server.js"]
