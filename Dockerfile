# The maevis relay with the web client built in: `docker build -t maevis-relay .`
# `--target machine` builds a Linux machine that runs agents, for trying maevis out.
FROM node:26.15.1-bookworm AS workspace
WORKDIR /src
RUN npm install --global pnpm@12.26.0
COPY . .
RUN pnpm install --frozen-lockfile --filter @maevis/monorepo --filter "maevis..." --filter "@maevis/web..."

FROM workspace AS web
RUN cd apps/web && pnpm exec vp build

FROM workspace AS machine
RUN cd apps/server && pnpm exec vp pack
RUN npm install --global --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code @openai/codex \
  && ln -s /src/apps/server/dist/bin.mjs /usr/local/bin/maevis \
  && chmod +x apps/server/dist/bin.mjs
USER node
WORKDIR /home/node
CMD ["maevis", "serve", "--host", "127.0.0.1"]

FROM golang:1.27.5-alpine AS go
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY relay relay
COPY cmd/maevis-relay cmd/maevis-relay
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /maevis-relay ./cmd/maevis-relay

FROM alpine:3.22 AS relay
RUN apk add --no-cache ca-certificates && adduser -D -H maevis && install -d -o maevis /data
COPY --from=go /maevis-relay /usr/local/bin/maevis-relay
COPY --from=web /src/apps/web/dist /web
USER maevis
ENV MAEVIS_RELAY_ADDR=:7070 MAEVIS_RELAY_DATA=/data MAEVIS_RELAY_WEB_DIR=/web
VOLUME /data
EXPOSE 7070
HEALTHCHECK --start-period=30s --start-interval=1s CMD wget -qO- http://127.0.0.1:7070/healthz || exit 1
ENTRYPOINT ["maevis-relay"]
