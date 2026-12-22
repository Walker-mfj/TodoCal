FROM golang:1.26-alpine@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /api ./cmd/api

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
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
