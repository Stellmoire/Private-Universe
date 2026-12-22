FROM node:22.22.1-bookworm-slim@sha256:4f77a690f2f8946ab16fe1e791a3ac0667ae1c3575c3e4d0d4589e9ed5bfaf3d
WORKDIR /app
# Debian security-supported media tools; no shell or network protocols are used for uploaded input.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server/ ./server/
COPY public/ ./public/
# Git checkouts may use a private umask; copied public code must be readable by the runtime UIDs.
RUN chmod -R a+rX /app/server /app/public && chmod a+r /app/package.json /app/package-lock.json \
    && mkdir -p /var/lib/private-universe && chown node:node /var/lib/private-universe && chmod 700 /var/lib/private-universe
USER node
ENV NODE_ENV=production DATA_DIR=/var/lib/private-universe PORT=8780 BIND_HOST=0.0.0.0
EXPOSE 8780
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node","-e","fetch('http://127.0.0.1:8780/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node","server/main.mjs"]
