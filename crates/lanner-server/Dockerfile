# Build from the crates/ directory so the path dependency resolves:
#   docker build -f lanner-server/Dockerfile -t lanner-server crates/
FROM rust:1.88-slim AS build
WORKDIR /src
COPY lanner-policy ./lanner-policy
COPY lanner-server ./lanner-server
WORKDIR /src/lanner-server
RUN cargo build --release --locked

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/lanner-server/target/release/lanner-server /lanner-server
ENV LANNER_BIND=0.0.0.0:8787
EXPOSE 8787
USER nonroot:nonroot
ENTRYPOINT ["/lanner-server"]
