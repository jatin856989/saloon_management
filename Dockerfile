FROM node:22-alpine AS app
WORKDIR /app
COPY app/package*.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
RUN npx tsc --noEmit && npm run build

FROM node:22-alpine AS build
WORKDIR /srv
COPY server/package*.json ./
RUN npm ci --no-audit --no-fund
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache ttf-dejavu fontconfig tini
WORKDIR /srv
ENV NODE_ENV=production APP_DIST=/srv/app-dist
COPY server/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /srv/dist ./dist
COPY server/migrations ./migrations
COPY --from=app /app/dist ./app-dist
COPY deploy/health.sh /health.sh
RUN chmod +x /health.sh
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--require", "./dist/otel.js", "dist/main.js"]
