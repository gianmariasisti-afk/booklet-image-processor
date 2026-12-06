# Build stage: install everything, build client and server, then drop dev dependencies.
FROM node:22-bookworm-slim AS build
# Toolchain in case a native module (better-sqlite3) has no prebuilt binary.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod --ignore-scripts

# Runtime stage
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    DATABASE_URL=/data/app.db \
    UPLOADS_DIR=/data/uploads \
    PORT=3000
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Mount a persistent volume at /data: it holds the database and every uploaded image.
# (No VOLUME instruction: Railway and similar hosts attach their own volumes and reject it.)
EXPOSE 3000
CMD ["node", "dist/index.js"]
