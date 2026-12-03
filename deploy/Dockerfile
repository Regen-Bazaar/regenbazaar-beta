# syntax=docker/dockerfile:1
# Multi-stage build for the Regen Bazaar web app (Next.js 15 standalone) in the pnpm monorepo.
# Build context = monorepo root.  Targets:
#   build   — full toolchain + deps + source; also used by the one-shot `migrate` service.
#   runtime — minimal standalone server (node apps/web/server.js).

FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /app

# ---- build: install workspace deps (cached on manifests), then build web ----
FROM base AS build
ENV NEXT_TELEMETRY_DISABLED=1
# Copy only manifests first so `pnpm install` is cached until deps change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/indexer/package.json apps/indexer/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/impact-engine/package.json packages/impact-engine/package.json
COPY packages/pipeline/package.json packages/pipeline/package.json
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
# Copy the rest of the source and build the standalone server.
# NEXT_PUBLIC_NETWORK is inlined at build time (web/src/lib/networks.ts): one image = one network.
ARG NEXT_PUBLIC_NETWORK=arbitrum-sepolia
ENV NEXT_PUBLIC_NETWORK=$NEXT_PUBLIC_NETWORK
ARG NEXT_PUBLIC_SALE_CURRENCY=
ENV NEXT_PUBLIC_SALE_CURRENCY=$NEXT_PUBLIC_SALE_CURRENCY
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=
ENV NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=$NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
# Email and social sign-in with a wallet made for the person (Privy). Public app id; empty = off.
ARG NEXT_PUBLIC_PRIVY_APP_ID=
ENV NEXT_PUBLIC_PRIVY_APP_ID=$NEXT_PUBLIC_PRIVY_APP_ID
COPY . .
RUN pnpm --filter web build

# ---- runtime: minimal image that serves the standalone bundle ----
FROM base AS runtime
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Next standalone output preserves the monorepo layout (outputFileTracingRoot = repo root):
#   apps/web/server.js  + traced node_modules + packages/*  live under .next/standalone.
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
# Creator photos live in a volume mounted here; the folder is made in the image so the volume starts owned by `node`.
RUN mkdir -p /data/media && chown node:node /data/media
EXPOSE 3000
USER node
CMD ["node", "apps/web/server.js"]
