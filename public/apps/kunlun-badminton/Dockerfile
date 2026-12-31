FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8780

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

COPY server/index.js ./server/
COPY src/ ./src/
COPY shared/ ./shared/
COPY vendor/ ./vendor/
COPY index.html styles.css ./

USER node
EXPOSE 8780
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "server/index.js"]
