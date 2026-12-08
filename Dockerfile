FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Optional build secret `extra_ca`: a CA bundle for networks that intercept TLS (not needed on normal networks).
RUN --mount=type=secret,id=extra_ca,required=false \
    sh -c '[ -f /run/secrets/extra_ca ] && export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; npm ci'
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts-app ./scripts-app
COPY shared ./shared
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node migrations ./migrations
# Admin scripts run inside the container, e.g. node dist/scripts-app/invite-create.js --uses 1 --days 14
USER node
EXPOSE 3000
CMD ["node", "dist/src/server.js"]
