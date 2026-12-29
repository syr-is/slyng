# End-to-end tests

Playwright drives the real web build against the real API, with SurrealDB, SeaweedFS and LiveKit in Docker.

```bash
pnpm --filter @slyng/e2e exec playwright install chromium   # once
pnpm --filter @slyng/e2e infra:up
pnpm --filter @slyng/e2e build:deps                         # after changing app or API code
pnpm --filter @slyng/e2e e2e
pnpm --filter @slyng/e2e infra:down
```

Ports are 5274 (web), 5275 (API) and 8120, 8353, 7890 (services), so the dev stack can stay up. Set `E2E_API_LOG=1` to see the API's output.
