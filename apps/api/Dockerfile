FROM golang:1.26-alpine@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS build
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
