# ==============================================================================
# Phase 4: 3-Layer Hybrid Access Gateway — Production Multi-Stage Dockerfile
# Routes Public Open-Core (L1), Enterprise JWT+License (L2) & A2A Ed25519+ZK (L3)
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV HYBRID_GATEWAY_PORT=8080

RUN addgroup -S gateway && adduser -S gateway -G gateway

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ARCHITECTURE.md ./
COPY src ./src

USER gateway
EXPOSE 8080

HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
