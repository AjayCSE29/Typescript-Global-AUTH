# Global AUTH — Agent Guide

This file is for AI agents and contributors working in this repository, or integrating it into a host application.

## Quick facts

- Fastify 5 plugin that adds registration, email verification, OTP login (2FA), and JWT authentication.
- Node.js 22+, TypeScript 5.9+, strict mode, ESM (`"type": "module"`).
- Owns three tables: `users`, `email_verifications`, `login_verifications` (prefixable via `TABLE_PREFIX`).
- PostgreSQL in production; SQLite for tests and quick starts.
- Email delivery is injectable; the default implementation calls the Brevo API.

## Commands (run in the repo root)

- `npm install` — install dependencies.
- `npm run typecheck` — `tsc --noEmit`.
- `npm test` — Vitest (tests use an in-memory SQLite database; no build required).
- `npm run build` — emits `dist/` from `src/` only (see `tsconfig.build.json`).
- `npm start` — runs the compiled server at `dist/index.js`.
- `npm pack --dry-run` — verifies the publishable tarball.

## Integration into a host application

The canonical, step-by-step recipe for adding Global AUTH to an existing Fastify application is in **`docs/INTEGRATION.md`**. Read it before writing integration code. A complete runnable example lives in **`examples/host-app/`**.

When integrating into a host app, follow these rules:

1. Install the package; never copy or edit `src/` from this repository into the host app.
2. The host provides a `Database` (SQLite or PostgreSQL, optionally wrapping its existing `pg` pool via `Database.fromPool`) and, if not using Brevo, `sendVerificationOtp` / `sendLoginOtp` implementations.
3. Set `JWT_SECRET` and `SECRET_KEY` from the environment; never hardcode secrets.
4. Prefer mounting under a route prefix such as `/api/v1/auth`.
5. If the host already has a `users` table, set `TABLE_PREFIX` (or `tablePrefix` on the `Database`) to avoid collisions.
6. Never log OTP codes or password hashes.
7. The login flow never returns a token from `POST /login`; a JWT is only issued by `POST /verify-login` after OTP verification.

## Conventions

- Exports in `src/public.ts` are the public API surface; keep it stable.
- New config values belong in `src/core/config.ts` with defaults, and must be documented in `README.md`.
- Behavior changes require tests in `tests/auth.test.ts`.
- Do not commit secrets, `.env`, `node_modules/`, or `dist/`.
