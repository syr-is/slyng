# syntax=docker/dockerfile:1
# ---- Base Stage ----
FROM node:22-alpine AS base

RUN corepack enable && corepack prepare pnpm@10.29.3 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./

# ---- Dependencies Stage ----
FROM base AS deps

COPY apps/slyng/web/package.json ./apps/slyng/web/
COPY packages/ts/types/package.json ./packages/ts/types/
COPY packages/ts/ui/package.json ./packages/ts/ui/
COPY packages/ts/app-core/package.json ./packages/ts/app-core/
COPY packages/ts/call-keys/package.json ./packages/ts/call-keys/
COPY packages/ts/key-trees/package.json ./packages/ts/key-trees/
COPY packages/ts/client/package.json ./packages/ts/client/

# No `inject-workspace-packages` here — the web image emits a static
# Vite build (adapter-static) and never invokes `pnpm deploy`, so we
# don't need the hardlinked dist injection that breaks mid-build
# resolution. Default symlinks are what we want: when each upstream
# workspace package writes to its own dist/, downstream packages'
# tsc/Vite see the freshly-built output via the live symlink.
RUN pnpm install

# ---- Builder Stage ----
FROM deps AS builder

# wasm-pack from Alpine edge/community is a prebuilt binary that
# pulls in a recent Rust toolchain transitively — much faster than
# `cargo install` from source. Mirrors the pattern used in the syr
# project's @syr-is/crypto build (docker/prod/syr.dockerfile).
RUN echo "http://dl-cdn.alpinelinux.org/alpine/edge/community" >> /etc/apk/repositories \
    && apk update \
    && apk add --no-cache wasm-pack

ARG PUBLIC_URL=https://slyng.gg
ARG SLYNG_API_URL=https://slyng.gg

ENV PUBLIC_URL=${PUBLIC_URL}
ENV SLYNG_API_URL=${SLYNG_API_URL}

COPY apps/slyng ./apps/slyng
COPY packages ./packages
COPY scripts/install-wasm-bindgen.sh ./scripts/
RUN ./scripts/install-wasm-bindgen.sh

# Build workspace packages in dependency order. `pnpm --filter` runs
# each package's own `build` script, which for @slyng/client invokes
# wasm-pack (web + node targets) before the tsc step. Each subsequent
# package's tsc resolves its workspace deps via the symlinks pnpm
# established at install time, picking up dist/ as it lands.
RUN pnpm --filter @slyng/key-trees build
RUN pnpm --filter @slyng/types build
RUN pnpm --filter @slyng/call-keys build
RUN pnpm --filter @slyng/client build
RUN pnpm --filter @slyng/app-core build
RUN pnpm --filter @slyng/ui build

# Drop wasm-pack and the edge repo — no need to keep the Rust
# toolchain around for the Vite build.
RUN apk del wasm-pack \
    && sed -i '/alpine\/edge\/community/d' /etc/apk/repositories \
    && rm -rf /var/cache/apk/*

# 3072, not 4096. The cap is an allowance, not a reservation: V8 grows the
# heap toward it and only collects hard as it approaches, so 4096 let this
# build peak at ~3.97 GB resident. The builder has ~3.5 GB free and no swap,
# so the kernel killed it first — and a SIGKILL writes nothing, which is why
# the deployment log ended mid-file with no error and Dokploy recorded
# "Cancelled" rather than "error".
#
# Measured on this tree: 4096 peaks at 3.97 GB, 3072 at 3.50 GB, and 2048
# fails outright with "JavaScript heap out of memory". So ~3 GB is the floor
# for this bundle; 3072 is the lowest cap that still builds, and it degrades
# honestly — if it ever does exceed, V8 reports a heap error instead of
# vanishing.
#
# This narrows the margin; it does not create one. 3.50 GB against ~3.5 GB
# free is still thin, and the builder wants swap so a transient spike costs
# throughput instead of the whole deployment. See DEPLOYMENT.md.
RUN NODE_OPTIONS="--max-old-space-size=3072" pnpm --filter @slyng/web build

# ---- Production Stage ----
FROM node:22-alpine AS production

WORKDIR /app

RUN npm i --no-save sirv@3

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 sveltekit

COPY --from=builder --chown=sveltekit:nodejs /app/apps/slyng/web/build ./build
COPY --chown=sveltekit:nodejs docker/prod/serve-web.mjs ./

USER sveltekit

EXPOSE 5174

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://0.0.0.0:5174/ || exit 1

CMD ["node", "serve-web.mjs"]
