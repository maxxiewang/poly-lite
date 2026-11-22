FROM node:24-bookworm-slim AS dependencies
WORKDIR /app/next
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --include=dev

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev

FROM dependencies AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && rm -rf .next/cache

FROM node:24-bookworm-slim
WORKDIR /app/next
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=production-dependencies --chown=node:node /app/next/node_modules ./node_modules
COPY --chown=node:node . .
COPY --from=build --chown=node:node /app/next/.next ./.next
USER node
CMD ["npm", "start", "--", "--hostname", "0.0.0.0"]
