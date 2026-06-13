---
name: Vitest v4 in api-server
description: Vitest 4 setup quirks and golden-test fixture pattern for the api-server ESM package.
---

# Vitest 4 `singleFork` (removed `poolOptions`)

Vitest 4 removed `poolOptions` from `defineConfig`. The equivalent is a top-level `singleFork: true` inside `test`:

```ts
// vitest.config.ts
export default defineConfig({
  test: {
    pool: "forks",
    singleFork: true,   // replaces poolOptions.forks.singleFork
  },
});
```

**Why:** golden tests import `@workspace/db` which creates a single `Pool` at module load; running workers in one fork avoids duplicate pool teardowns and "pool ended" errors.

# Golden-test fixture pattern

- Insert a dedicated aircraft + rate schedule in `beforeAll`, track IDs, delete in `afterAll`.
- Call `generateStandardLines` directly (no HTTP layer needed) — it takes `scheduleId, startYear, numYears, aircraft[], yearWeeks, totalWeeks, crewSize, linemanCount, truckCount`.
- Call `pool.end()` in `afterAll` (exported from `@workspace/db`) so vitest exits cleanly.
- Use `sectionTotal` helper: mob lines use raw `extension`; weekly lines use `extension × normWeeks(weeks)`.
- When searching by label fragment with `Array.find`, filter by `section` too — multiple lines can share the same label prefix (e.g. "Per Diem / Lodging" for both mob and weekly).

# DATABASE_URL in tests

Tests use the dev `DATABASE_URL` directly — no separate test DB. Fixture isolation is achieved by inserting unique rows (unique aircraft name, unique rate schedule name) and cleaning up in `afterAll`. No test DB provisioning is needed.
