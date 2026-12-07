# Build context is the REPO ROOT (docker-compose.yml: context ".", dockerfile web/Dockerfile) so that
# shared/ (the exercise catalogue, alias @shared) is readable.
FROM node:22-alpine AS build
WORKDIR /repo
COPY web/package.json web/package-lock.json ./web/
# Optional build secret `extra_ca`: a CA bundle for networks that intercept TLS (not needed on normal networks).
RUN --mount=type=secret,id=extra_ca,required=false \
    sh -c '[ -f /run/secrets/extra_ca ] && export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; npm ci --prefix web'
COPY shared ./shared
COPY web ./web
RUN npm --prefix web run build

FROM nginx:alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY web/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /repo/web/dist /usr/share/nginx/html
EXPOSE 80
