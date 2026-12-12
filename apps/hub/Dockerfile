# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /app

# Stage 1: Install dependencies and compile workspace packages
FROM base AS builder
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/hub/package.json ./apps/hub/
RUN pnpm install --frozen-lockfile --filter @blip/shared... --filter @blip/hub...

COPY packages/shared ./packages/shared
COPY apps/hub ./apps/hub
COPY fixtures ./fixtures
RUN pnpm --filter @blip/shared build && pnpm --filter @blip/hub build

# Stage 2: Production-only minimal runtime image (non-root user)
FROM node:22-alpine AS runner
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/hub/package.json ./apps/hub/
RUN pnpm install --frozen-lockfile --prod --filter @blip/shared... --filter @blip/hub...

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/hub/dist ./apps/hub/dist
COPY --from=builder /app/fixtures ./fixtures

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1

CMD ["node", "apps/hub/dist/index.js"]
