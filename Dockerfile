# Two images: `api` (also runs the migrations and the first seed) and `web` (the screens, behind Caddy).
FROM node:22-bookworm-slim AS base
ENV PUPPETEER_SKIP_DOWNLOAD=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/

FROM base AS web-build
RUN pnpm install --frozen-lockfile --filter frontend
COPY frontend frontend
# The public page's own address, if it has one, and the system's (see frontend/src/lib/site.ts).
ARG VITE_PUBLIC_ADDRESS= VITE_SYSTEM_ADDRESS=
# Same address as the screens: Caddy passes /api on to the server.
RUN VITE_API_URL=/api VITE_PUBLIC_ADDRESS="$VITE_PUBLIC_ADDRESS" VITE_SYSTEM_ADDRESS="$VITE_SYSTEM_ADDRESS" pnpm --filter frontend build

FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/frontend/dist /srv

FROM base AS api
# Chromium prints the PDFs; openssl is for Prisma.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium openssl ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/*
COPY backend/prisma/schema.prisma backend/prisma/
RUN pnpm install --frozen-lockfile --filter backend
COPY backend backend
RUN pnpm --filter backend build \
 && mkdir -p /data/uploads \
 && chown -R node:node /data/uploads backend/assets/print
ENV NODE_ENV=production TZ=Africa/Cairo UPLOADS_DIR=/data/uploads PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
USER node
WORKDIR /app/backend
EXPOSE 3000
CMD ["node", "dist/main.js"]
