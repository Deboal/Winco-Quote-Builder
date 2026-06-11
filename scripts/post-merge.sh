#!/bin/bash
set -e
pnpm install --frozen-lockfile
# Apply additive schema migrations via raw SQL (idempotent).
# drizzle-kit push is NOT used here: it requires a TTY (fails in CI/post-merge)
# and would attempt to DROP the session table (unmanaged, created at boot).
pnpm --filter @workspace/scripts run migrate
