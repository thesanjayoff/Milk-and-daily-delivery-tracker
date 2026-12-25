FROM node:22-alpine

WORKDIR /app

COPY server/ ./server/

RUN mkdir -p /data && chown -R node:node /data /app
USER node

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV SYNC_DB_PATH=/data/sync.sqlite

EXPOSE 8787

CMD ["node", "server/index.mjs"]
