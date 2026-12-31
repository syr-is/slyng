# End-to-end tests

Playwright drives the real web build against the real API, with SurrealDB, SeaweedFS and LiveKit in Docker.

```bash
pnpm --filter @slyng/e2e exec playwright install chromium   # once
pnpm --filter @slyng/e2e infra:up
pnpm --filter @slyng/e2e build:deps                         # after changing app or API code
pnpm --filter @slyng/e2e e2e
pnpm --filter @slyng/e2e infra:down
```

Two servers run, so that accounts can move from one to the other, and each has its own `slyng-worker`. `build:deps` builds that too, so it needs Rust.

Ports are 5274 and 5276 (web), 5275 and 5277 (API), 5278 and 5279 (where the workers call in) and 8120, 8353, 7890 (services), so the dev stack can stay up. Set `E2E_API_LOG=1` to see what the APIs and workers print.

To test several copies of the repository at once, give each its own `E2E_SHIFT` (1, 2, 3 and so on) for all of these commands. It moves every port by 100 for each step.
