# ==============================================================================
# Platform #5: Nexus Link — Production Multi-Stage Non-Root Dockerfile
# Serves Headless Browser Fleet Dashboard (GET /) + REST API + /api/metrics
# Optional Chromium installation via --build-arg ENABLE_CHROMIUM=true
# ==============================================================================
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS runner
ARG ENABLE_CHROMIUM=false
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV NEXUS_LINK_PORT=3005
ENV NEXUS_LINK_DATA_DIR=/app/data

RUN if [ "$ENABLE_CHROMIUM" = "true" ]; then \
      apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont; \
    fi \
  && addgroup -S nexuslink && adduser -S nexuslink -G nexuslink \
  && mkdir -p /app/data && chown -R nexuslink:nexuslink /app

ENV CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ARCHITECTURE.md ./
COPY src ./src

USER nexuslink
EXPOSE 3005

HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3005/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--import", "tsx", "src/server.ts"]
