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
# The build also downloads the pinned pose model (scripts/copy-mediapipe.mjs, sha256-checked) and copies the WASM
# runtime into dist/mediapipe/ under hashed names, so it needs the same optional `extra_ca` secret as npm ci.
# Offline builds: pass the model file as the optional `pose_model` secret; it becomes MEDIAPIPE_MODEL_FILE and is
# still checked against the pinned sha256, e.g.
#   docker build --secret id=pose_model,src=./pose_landmarker_lite.task -f web/Dockerfile .
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=secret,id=pose_model,required=false \
    sh -c 'if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
           if [ -f /run/secrets/pose_model ]; then export MEDIAPIPE_MODEL_FILE=/run/secrets/pose_model; fi; \
           npm --prefix web run build'

FROM nginx:alpine
# The nginx image renders /etc/nginx/templates/*.template with envsubst at start (only variables set in the
# environment are replaced, so nginx's own $host etc. are untouched). PUBLIC_ORIGIN is the redirect target.
ENV PUBLIC_ORIGIN=http://localhost:8080
COPY web/nginx.conf /etc/nginx/templates/default.conf.template
COPY web/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /repo/web/dist /usr/share/nginx/html
EXPOSE 80
