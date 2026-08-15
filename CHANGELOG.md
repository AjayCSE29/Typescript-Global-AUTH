# Changelog

All notable changes to this project are documented in this file.

## [Unreleased]

### Added

- `Database.fromPool(pool)` to reuse an existing `pg` pool from the host application.
- `TABLE_PREFIX` configuration so auth tables can be namespaced and avoid collisions with existing tables (`ga_users`, `ga_email_verifications`, ...).
- `tokenClaims` option on `createApp` and `authPlugin` to embed custom claims in the issued JWT.
- `docs/INTEGRATION.md` canonical integration recipe.
- `examples/host-app` runnable reference application.
- `AGENTS.md` with repository and integration conventions.
- MIT license, GitHub Actions CI (typecheck, tests, build, pack, publish-on-tag).
- `CHANGELOG.md` and `CONTRIBUTING.md`.

### Changed

- `npm run build` now emits `dist/` without tests; `npm start` uses the compiled `dist/index.js`.
- The package is publishable (`main`, `types`, `exports`, `files`) with a library entry at `src/public.ts`.
- Fastify plugin registration (`authPlugin`) for mounting auth routes on an existing application.
- Library no longer imports `dotenv`; the standalone server entry point loads `.env`.
- Zod OTP schemas honor `OTP_LENGTH`.
