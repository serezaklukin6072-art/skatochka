FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir /app/runtime && chown node:node /app/runtime
COPY --chown=node:node server/ ./server/
COPY --chown=node:node data/ ./data/
COPY --chown=node:node assets/ ./assets/
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY --chown=node:node *.js *.html *.css favicon.svg ./
USER node
ENV NODE_ENV=production TOCHKA_HOST=0.0.0.0 TOCHKA_DATA_DIR=/app/runtime PORT=4174
EXPOSE 4174
CMD ["node", "server/server.cjs"]
