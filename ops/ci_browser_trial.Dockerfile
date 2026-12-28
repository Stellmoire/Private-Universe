FROM node:22.22.1-bookworm-slim@sha256:4f77a690f2f8946ab16fe1e791a3ac0667ae1c3575c3e4d0d4589e9ed5bfaf3d AS node22
FROM mcr.microsoft.com/playwright@sha256:6e4815b5ff11cda4a541946976a4d75be8ad3aa034198628327e1e251067d79e
COPY --from=node22 /usr/local/bin/node /opt/velour-node/bin/node
COPY --from=node22 /usr/local/lib/node_modules/npm /opt/velour-node/npm
ENV PATH=/opt/velour-node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /src
COPY source/package.json source/package-lock.json ./
RUN test "$(node --version)" = v22.22.1 && touch /tmp/velour-user.npmrc /tmp/velour-global.npmrc && node /opt/velour-node/npm/bin/npm-cli.js ci --ignore-scripts --no-audit --no-fund --engine-strict --registry=https://registry.npmjs.org/ --userconfig=/tmp/velour-user.npmrc --globalconfig=/tmp/velour-global.npmrc && rm -f /tmp/velour-user.npmrc /tmp/velour-global.npmrc
COPY source/ ./
