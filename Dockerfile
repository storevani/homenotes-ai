FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
# argon2 is a native module: it needs a compiler at build time (both stages
# install it, because the runtime stage does its own production install).
RUN apk add --no-cache python3 make g++
RUN npm ci
COPY . .
RUN npm run build
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DATA_DIR=/app/data
RUN addgroup -S app && adduser -S app -G app
COPY --chown=app:app package.json package-lock.json* ./
RUN apk add --no-cache python3 make g++ && npm ci --omit=dev && npm cache clean --force && apk del python3 make g++
COPY --chown=app:app --from=build /app/dist-server ./dist-server
COPY --from=build /app/server-rust/schema/device-sync.sql ./server-rust/schema/device-sync.sql
COPY --chown=app:app --from=build /app/dist-client ./dist-client
RUN install -d -o app -g app /app/data /app/data/attachments
USER app
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist-server/src/index.js"]
