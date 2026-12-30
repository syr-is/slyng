# syntax=docker/dockerfile:1
# The public site (slyng.gg): prerendered HTML served by sirv.
# ---- Builder Stage ----
FROM node:20-alpine AS builder

RUN corepack enable && corepack prepare pnpm@10.29.3 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/slyng/landing/package.json ./apps/slyng/landing/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @slyng/landing

COPY apps/slyng/landing ./apps/slyng/landing
RUN pnpm --filter @slyng/landing build

# ---- Production Stage ----
FROM node:20-alpine AS production

RUN npm i -g sirv-cli

WORKDIR /app

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 sveltekit

COPY --from=builder --chown=sveltekit:nodejs /app/apps/slyng/landing/build ./build

USER sveltekit

EXPOSE 5176

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://0.0.0.0:5176/ || exit 1

CMD ["sirv", "build", "--host", "0.0.0.0", "--port", "5176"]
