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
# The nginx image renders /etc/nginx/templates/*.template with envsubst at start (only variables set in the
# environment are replaced, so nginx's own $host etc. are untouched). PUBLIC_ORIGIN is the redirect target.
ENV PUBLIC_ORIGIN=http://localhost:8080
COPY web/nginx.conf /etc/nginx/templates/default.conf.template
COPY web/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /repo/web/dist /usr/share/nginx/html
EXPOSE 80
