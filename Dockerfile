# Base images are pinned by digest. Update the tag and digest together.
FROM node:24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS build-base
WORKDIR /app

FROM build-base AS web
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/web/index.html apps/web/vite.config.ts apps/web/tsconfig.json apps/web/tsconfig.node.json ./
COPY apps/web/src ./src
COPY apps/api/src/modules/adPulse/conversionOutcomePolicy.ts apps/api/src/modules/adPulse/reportMetricPolicy.ts apps/api/src/modules/adPulse/audienceMovementPolicy.ts apps/api/src/modules/adPulse/accountInterpretationPolicy.ts /app/apps/api/src/modules/adPulse/
COPY apps/web/licenses ./licenses
ARG VITE_ADPULSE_EMAIL_AUTH_ENABLED=false
# Where users of this installation find its source code. Change it if you run a modified version.
ARG VITE_ADPULSE_SOURCE_URL=
RUN VITE_API_BASE_URL=/api npm run build:verify

FROM build-base AS api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/api/prisma.config.ts apps/api/tsconfig.json apps/api/tsconfig.build.json ./
COPY apps/api/prisma ./prisma
COPY apps/api/src ./src
RUN npm run build:verify

FROM build-base AS runtime-dependencies
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
COPY apps/api/scripts/write-third-party-notices.mjs ./scripts/
RUN node scripts/write-third-party-notices.mjs THIRD-PARTY-NOTICES.txt

# The runtime dependencies and the Prisma CLI, at the locked versions. The other build tools stay out.
FROM build-base AS migration-dependencies
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm pkg set "dependencies.prisma=$(npm pkg get devDependencies.prisma | tr -d '"')" \
  && npm pkg delete devDependencies \
  && npm install --omit=dev --omit=optional --no-audit --no-fund
# Prisma's installer can finish without the engine if the download fails. The migration would then stop at the start.
RUN ls node_modules/@prisma/engines/schema-engine-*
COPY apps/api/scripts/write-third-party-notices.mjs ./scripts/
RUN node scripts/write-third-party-notices.mjs THIRD-PARTY-NOTICES.txt

FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS slim
WORKDIR /app
ENV NODE_ENV=production
COPY LICENSE NOTICE THIRD_PARTY.md ./
# Neither image installs packages, and the bundled package managers bring their own vulnerabilities.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Runs migrations, the release backfill and operator commands, then exits.
FROM slim AS migration
# Prisma's migration engine needs OpenSSL, which the slim image leaves out.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=api /app/package.json /app/prisma.config.ts ./
COPY --from=migration-dependencies /app/node_modules ./node_modules
COPY --from=migration-dependencies /app/THIRD-PARTY-NOTICES.txt ./
COPY --from=api /app/prisma ./prisma
COPY --from=api /app/dist ./dist
ARG ADPULSE_REVISION=unknown
LABEL org.opencontainers.image.title="AdPulse migration" \
  org.opencontainers.image.licenses="AGPL-3.0-only" \
  org.opencontainers.image.revision="$ADPULSE_REVISION"
COPY --chmod=0444 deploy/migration-entrypoint.sh /usr/local/bin/adpulse-migration-entrypoint
USER node
ENTRYPOINT ["sh", "/usr/local/bin/adpulse-migration-entrypoint"]
CMD ["node", "--enable-source-maps", "dist/scripts/deployWithMigrations.js", "--maintenance-only"]

FROM slim AS runtime
ENV ADPULSE_FRONTEND_DIR=/app/web-dist
COPY --from=api /app/package*.json ./
COPY --from=runtime-dependencies /app/node_modules ./node_modules
COPY --from=runtime-dependencies /app/THIRD-PARTY-NOTICES.txt ./
COPY --from=api /app/dist ./dist
COPY --from=web /app/apps/web/dist ./web-dist
ARG ADPULSE_REVISION=unknown
LABEL org.opencontainers.image.title="AdPulse" \
  org.opencontainers.image.licenses="AGPL-3.0-only" \
  org.opencontainers.image.revision="$ADPULSE_REVISION"
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/index.js"]
