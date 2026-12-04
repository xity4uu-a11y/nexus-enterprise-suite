# ==============================================================================
# Platform #3: TrustChain ID — Production Multi-Stage Non-Root Dockerfile
# Serves Machine KYC Control Plane Dashboard (GET /) + REST API + /api/metrics
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV TRUSTCHAIN_PORT=3003
ENV TRUSTCHAIN_DATA_DIR=/app/data

RUN addgroup -S trustchain && adduser -S trustchain -G trustchain \
  && mkdir -p /app/data && chown -R trustchain:trustchain /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ARCHITECTURE.md ./
COPY src ./src

USER trustchain
EXPOSE 3003

HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3003/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
