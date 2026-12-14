# Pickme — API + app web num único serviço
FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production TZ=Europe/Lisbon DB_PATH=/data/pickme.db WEB_DIST=/app/web/dist PORT=4000
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY --from=web /app/web/dist /app/web/dist
EXPOSE 4000
CMD ["node", "src/index.js"]
