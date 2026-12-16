FROM node:24-bookworm-slim
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && mkdir -p /data && chown node:node /data
COPY backend/src ./src
COPY backend/admin ./admin
COPY index.html mondo.html roadmap.html diario.html galleria.html chi-siamo.html collabora.html privacy.html segui.html robots.txt sitemap.xml .nojekyll /app/
COPY assets /app/assets
ARG GATTO_REVISION=unknown
LABEL org.opencontainers.image.revision=$GATTO_REVISION
ENV NODE_ENV=production GATTO_CONFIG=/run/gatto/config.yml GATTO_DATA=/data
USER node
CMD ["node", "src/server.mjs"]
