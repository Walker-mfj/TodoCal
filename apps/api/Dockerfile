FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /api ./cmd/api

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
ARG GIT_COMMIT
LABEL io.todocal.scheduler-lock=v1
# Provider-neutral release metadata for diagnostics and error reporting.
ENV APP_RELEASE=$GIT_COMMIT
RUN apk add --no-cache ca-certificates && adduser -D -u 10001 app
COPY --from=build /api /usr/local/bin/todocal-api
COPY start.sh /usr/local/bin/start-api
USER app
EXPOSE 10000
ENTRYPOINT ["sh", "/usr/local/bin/start-api"]
