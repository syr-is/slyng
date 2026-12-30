# syntax=docker/dockerfile:1
# ---- Builder Stage ----
FROM rust:1-bookworm AS builder

WORKDIR /app

# packages/rust in full: the Cargo workspace lists every member, so cargo
# refuses to build one without the others present.
COPY packages/proto ./packages/proto
COPY packages/rust ./packages/rust

RUN cargo build --release --manifest-path packages/rust/Cargo.toml -p slyng-worker

# ---- Production Stage ----
# No shell or package manager, just glibc and the CA certificates. Runs as an
# unprivileged user and has a writable /tmp, where archives are put together.
FROM gcr.io/distroless/cc-debian12:nonroot AS production

COPY --from=builder /app/packages/rust/target/release/slyng-worker /usr/local/bin/slyng-worker

# No HEALTHCHECK: the worker answers no requests, and it exits if it can't run.
ENTRYPOINT ["slyng-worker"]
