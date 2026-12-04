# ==============================================================================
# DePIN Phase 1: nexus-node — Production Multi-Stage Non-Root Dockerfile
# Independent Decentralized Browser Worker Node (Runs on Bare Metal / Akash / Home PC)
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV NEXUS_NODE_PORT=3201

RUN addgroup -S nexusnode && adduser -S nexusnode -G nexusnode

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ARCHITECTURE.md ./
COPY src ./src

USER nexusnode
EXPOSE 3201

HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3201/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
