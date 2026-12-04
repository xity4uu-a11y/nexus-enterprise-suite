# ==============================================================================
# Platform #7: DreamForge — Production Multi-Stage Non-Root Dockerfile
# Serves Synthetic Data & Physics Control Plane Dashboard (GET /) + REST API + /api/metrics
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV DREAMFORGE_PORT=3007
ENV DREAMFORGE_DATA_DIR=/app/data

RUN addgroup -S dreamforge && adduser -S dreamforge -G dreamforge \
  && mkdir -p /app/data && chown -R dreamforge:dreamforge /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ARCHITECTURE.md ./
COPY src ./src

USER dreamforge
EXPOSE 3007

HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3007/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
