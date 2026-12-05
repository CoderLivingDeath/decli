FROM oven/bun:1.4.5-alpine

WORKDIR /app

COPY apps/registry/package.json ./package.json
COPY apps/registry/src ./src
COPY apps/registry/migrations ./migrations
COPY apps/registry/scripts ./scripts

RUN addgroup -S decli && adduser -S decli -G decli \
  && mkdir -p /data \
  && chown -R decli:decli /app /data

USER decli

EXPOSE 8080

CMD ["bun", "src/server.ts"]
