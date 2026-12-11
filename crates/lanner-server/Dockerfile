# Build from the workspace root, because lanner-server is a workspace member:
#   docker build -f crates/lanner-server/Dockerfile -t lanner-server .
# Needs a registry (crates.io) at build time and nothing at run time: TLS roots are compiled in.
FROM rust:1.88-slim AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN cargo build --release --locked -p lanner-server

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/target/release/lanner-server /lanner-server
ENV LANNER_BIND=0.0.0.0:8787
EXPOSE 8787
USER nonroot:nonroot
ENTRYPOINT ["/lanner-server"]
