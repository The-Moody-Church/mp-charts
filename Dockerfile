# syntax=docker/dockerfile:1

# Stage 1: Dependencies
FROM node:24.24.0-alpine AS deps
WORKDIR /app

# Install dependencies based on package-lock.json
COPY package.json package-lock.json* ./
RUN npm ci

# Stage 2: Builder
FROM node:24.24.0-alpine AS builder
WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Set environment variables for build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build the application.
#
# Server Actions encryption key: Next derives every Server Action ID from it
# at build time, so it must be the SAME on every build. Without it each build
# renames every action, and a tab opened before a deploy gets "Failed to find
# Server Action" on its next one — sign-out included.
#
# It arrives as a BuildKit secret so it never appears in build args, ENV or
# `docker history`. The secret is optional: a build that has none (a local
# build, or a CI job that passes no secrets) falls through the `if`, and Next
# generates a throwaway per-build key. (CI's `build-scan-and-push` job, which
# ships the image, passes it.) Next still writes the key it used into
# .next/server/server-reference-manifest.json, so the image itself carries it
# and the runtime env does not need it.
# Changing the secret does NOT invalidate this layer's cache: an unchanged
# build context reuses the cached build with the key it was made with, so a
# rotation needs a commit that changes the build context.
RUN --mount=type=secret,id=NEXT_SERVER_ACTIONS_ENCRYPTION_KEY \
    if [ -f /run/secrets/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY ]; then \
      export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY)"; \
    fi; \
    npm run build

# Fail the image build if the server build ships an npm file outside the
# production graph without optional peers (the audit gate's
# production_via_optional_peer proof covers only the lockfile graph; this
# checks the standalone output that the runner stage copies). Same check as
# CI's `verify` step; scripts/standalone-check-lib.mjs has the rule.
RUN node scripts/check-standalone.mjs

# Stage 3: Runner
FROM node:24.24.0-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Patch Alpine OS packages to pick up security fixes (e.g. zlib CVE-2026-22184)
RUN apk update && apk upgrade --no-cache && rm -rf /var/cache/apk/*

# Remove npm (and its vulnerable transitive deps like glob, tar) since
# the runner only needs the node binary to execute server.js
RUN npm uninstall -g npm

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy necessary files from builder
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# Create data directory for runtime config (volume mount point)
# feature-access.json is not built into the image: it is created on the volume
# later, if at all. loadFeatureAccess() returns safe defaults when the file
# doesn't exist.
RUN mkdir -p data

# Set correct permissions
RUN chown -R nextjs:nodejs /app

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
