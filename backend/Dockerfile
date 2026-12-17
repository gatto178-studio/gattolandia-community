FROM node:24-bookworm-slim AS permission-check
COPY backend/src/server.mjs /tmp/server.mjs
RUN chmod 0700 /tmp/server.mjs && chmod 0644 /tmp/server.mjs
USER node
RUN node -e "require('node:fs').readFileSync('/tmp/server.mjs')" && touch /tmp/source-readable

FROM node:24-bookworm-slim
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir -p /data && chown node:node /data
COPY backend/src ./src
COPY backend/admin ./admin
COPY index.html mondo.html roadmap.html diario.html galleria.html chi-siamo.html collabora.html privacy.html segui.html robots.txt sitemap.xml .nojekyll /app/
COPY assets /app/assets
COPY --from=permission-check /tmp/source-readable /tmp/source-readable
RUN rm /tmp/source-readable \
  && find /app/backend/src /app/backend/admin /app/assets -type d -exec chmod 0755 {} + \
  && find /app/backend/src /app/backend/admin /app/assets -type f -exec chmod 0644 {} + \
  && find /app -maxdepth 1 -type f -exec chmod 0644 {} +
ARG GATTO_REVISION=unknown
LABEL org.opencontainers.image.revision=$GATTO_REVISION
ENV NODE_ENV=production GATTO_CONFIG=/run/gatto/config.yml GATTO_DATA=/data
USER node
CMD ["node", "src/server.mjs"]
