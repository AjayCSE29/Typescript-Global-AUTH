# Contributing

## Setup

```bash
npm install
cp .env.example .env
```

## Verification

Run the full suite before opening a pull request:

```bash
npm run typecheck
npm test
npm run build
npm pack --dry-run
```

Tests run against an in-memory SQLite database and must pass on Node 22 and 24 (CI checks both).

## Structure

- `src/app.ts` — Fastify app factory, routes, and Fastify plugin.
- `src/public.ts` — public library surface exported from the package root.
- `src/core/` — configuration and security primitives (bcrypt, OTP, JWT).
- `src/database/` — database adapter, models, and persistence layer.
- `src/services/` — OTP flows and email delivery.
- `src/schemas/` — Zod request validation and response types.
- `examples/host-app/` — runnable integration example.
- `tests/` — Vitest integration and security tests.

## Guidelines

- Keep the public API surface minimal and stable. Anything exported from `src/public.ts` is public API.
- Add or update tests for any behavior change; the suite must stay green.
- New configuration values belong in `src/core/config.ts` with defaults, and must be documented in `README.md`.
- Do not commit secrets, `.env` files, `node_modules/`, or `dist/`.

## Releasing

1. Update `CHANGELOG.md` and the `version` field in `package.json`.
2. Commit with a conventional message (e.g. `feat: ...`, `fix: ...`).
3. Tag the release (`git tag v1.0.1`) and push the tag; CI publishes to npm.
