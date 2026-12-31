# syntax=docker/dockerfile:1
# The docs (docs.slyng.gg): prerendered pages, with Markdown for tools that ask for it.
# ---- Builder Stage ----
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@10.29.3 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/slyng/docs/package.json ./apps/slyng/docs/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @slyng/docs

COPY apps/slyng/docs ./apps/slyng/docs
COPY packages/proto/bot.proto ./packages/proto/
RUN pnpm --filter @slyng/docs build

# ---- Production Stage ----
FROM node:22-alpine AS production

WORKDIR /app

RUN npm i --no-save sirv@3

RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 sveltekit

COPY --from=builder --chown=sveltekit:nodejs /app/apps/slyng/docs/build ./build
COPY --chown=sveltekit:nodejs apps/slyng/docs/server.js ./server.mjs

USER sveltekit

EXPOSE 5177

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://0.0.0.0:5177/ || exit 1

CMD ["node", "server.mjs"]
