# ==============================================================================
# DePIN Phase 2 Step 3: apps/node-dashboard — Production Multi-Stage Dockerfile
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
ARG NEXT_PUBLIC_NEXUS_ROUTER_URL=https://router.nexuslink.network
ENV NEXT_PUBLIC_NEXUS_ROUTER_URL=$NEXT_PUBLIC_NEXUS_ROUTER_URL
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3210
ENV HOSTNAME=0.0.0.0

RUN addgroup -S nextjs && adduser -S nextjs -G nextjs
COPY --from=builder --chown=nextjs:nextjs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nextjs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3210
CMD ["node", "server.js"]
