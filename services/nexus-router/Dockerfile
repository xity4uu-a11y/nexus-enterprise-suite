# ==============================================================================
# DePIN Phase 1: nexus-router — Production Multi-Stage Non-Root Dockerfile
# Decentralized Geo-Router, 3-Node Consensus & Slashing Control Plane (:3200)
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV NEXUS_ROUTER_PORT=3200

RUN addgroup -S nexusrouter && adduser -S nexusrouter -G nexusrouter

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ARCHITECTURE.md ./
COPY src ./src

USER nexusrouter
EXPOSE 3200

HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3200/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
