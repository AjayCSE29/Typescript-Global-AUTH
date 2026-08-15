# Global AUTH

A reusable **TypeScript authentication framework for Fastify applications**. Global AUTH provides registration, email verification, email OTP login (2FA), and JWT-based authentication as a self-contained authentication module that can be mounted into a Node.js application.

> The original repository was a Python/FastAPI package. This repository is now fully migrated to TypeScript and uses Fastify, PostgreSQL in production, SQLite for tests, Zod validation, bcrypt password hashing, and signed JWTs.

## Features

The implementation includes user registration with username, email, and password; bcrypt password hashing; email verification before login; registration and login OTP delivery through Brevo; five-minute OTP expiration by default; configurable attempt limits and resend cooldowns; SHA-256 OTP storage; single-use OTPs; login 2FA; JWT bearer authentication; a protected `GET /me` endpoint; and IPv4/IPv6 client-IP metadata.

The login flow intentionally never returns a JWT from `POST /login`. It first creates a login challenge and sends an OTP. The JWT is issued only by `POST /verify-login` after the OTP has been successfully verified.

## Technology stack

| Layer | Technology |
|---|---|
| Language | TypeScript 5.9+ |
| Runtime | Node.js 22+ |
| Web framework | Fastify 5 |
| Validation | Zod 4 |
| Database | PostgreSQL in production; SQLite-compatible adapter for tests |
| Password hashing | bcryptjs |
| JWT | jsonwebtoken |
| Email | Brevo Transactional API via `fetch` |
| Tests | Vitest |

## Installation

Consumers install the published package:

```bash
npm install global-auth
```

For development in this repository:

```bash
npm install
cp .env.example .env
npm run build
npm test
```

Start the compiled server with:

```bash
npm start
```

For local development with automatic TypeScript reloads:

```bash
npm run dev
```

The service exposes the routes without a prefix. A host application can register the Fastify plugin (see [Using Global AUTH in your own app](#using-global-auth-in-your-own-app)) and mount it behind `/api/v1/auth`, or use the routes directly. The repository includes an executable entry point in `src/index.ts` and the application factory in `src/app.ts`. The library API surface is exported from `src/public.ts`.

## Using Global AUTH in your own app

The package exposes a library entry point at its package root. Two integration styles are supported.

> The canonical, step-by-step integration recipe lives in **[`docs/INTEGRATION.md`](docs/INTEGRATION.md)**, and a complete runnable example in **[`examples/host-app/`](examples/host-app/)**. Both cover database reuse, table prefixes, custom JWT claims, email delivery, and bringing existing users in.

### As a Fastify plugin

Register the plugin on an existing Fastify instance. The plugin creates the required tables and adds the auth routes to the instance. Host it behind any prefix with the `prefix` option:

```ts
import Fastify from "fastify";
import { authPlugin, Database } from "global-auth";

const database = new Database({ url: process.env.DATABASE_URL });
const app = Fastify();

await app.register(authPlugin, {
  prefix: "/api/v1/auth",
  database,
  dependencies: {
    sendVerificationOtp: async (email, otp) => { /* your email provider */ },
    sendLoginOtp: async (email, otp) => { /* your email provider */ },
  },
});

await app.listen({ port: 3000 });
```

The `dependencies` object lets you replace the built-in Brevo email delivery. Without it, the built-in Brevo sender is used.

### As a standalone application factory

```ts
import { createApp, Database } from "global-auth";

const database = new Database({ url: process.env.DATABASE_URL });
const app = await createApp(database, {
  sendVerificationOtp: async (email, otp) => { /* ... */ },
  sendLoginOtp: async (email, otp) => { /* ... */ },
});
await app.listen({ port: 8000 });
```

Both `createApp` and `authPlugin` accept an optional `config` object that overrides individual settings for that application:

```ts
await createApp(database, {}, {
  JWT_SECRET: process.env.JWT_SECRET,
  OTP_LENGTH: 8,
  TRUST_PROXY_HEADERS: true,
});
```

The plugin options also support `tokenClaims`, a function that adds custom claims to the issued JWT (the `sub` claim is always the user id):

```ts
await app.register(authPlugin, {
  database,
  tokenClaims: (user) => ({ email: user.email }),
});
```

To reuse an existing `pg` connection pool from the host, wrap it instead of opening a second one:

```ts
import pg from "pg";
const database = Database.fromPool(new pg.Pool({ connectionString: process.env.DATABASE_URL }));
```

To avoid collisions when the database already has a `users` table, namespace the tables:

```ts
const database = new Database({ url: process.env.DATABASE_URL, tablePrefix: "ga_" });
```

Note: configuration is process-global. When multiple Global AUTH instances run in one process they must share the same configuration.

## Configuration

Settings are read from environment variables through `src/core/config.ts`. The library reads `process.env` when the module loads and does not load `.env` files itself (the standalone server entry point does). `createSettings(env)` builds a settings object from any environment source, and `applySettings(partial)` overrides individual values, which `createApp` and `authPlugin` use internally via their `config` option.

| Variable | Required | Default | Description |
|---|---:|---:|---|
| `APP_NAME` | No | `Global AUTH` | Application name. |
| `API_VERSION` | No | `v1` | API version label. |
| `HOST` | No | `0.0.0.0` | Bind address. |
| `PORT` | No | `8000` | Bind port. |
| `DATABASE_URL` | No | `sqlite://./global-auth.sqlite` | Use a `postgresql://...` URL for PostgreSQL. |
| `JWT_SECRET` | Yes in production | Development placeholder | Secret used to sign JWTs. |
| `JWT_ALGORITHM` | No | `HS256` | JWT signing algorithm. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | No | `60` | Access-token lifetime. |
| `SECRET_KEY` | Yes in production | Development placeholder | General application secret. |
| `DEBUG` | No | `false` | Enables Fastify logging. |
| `BREVO_API_KEY` | Only for real email delivery | Empty | Brevo API key. |
| `BREVO_SENDER_EMAIL` | Only for real email delivery | Empty | Verified Brevo sender. |
| `BREVO_SENDER_NAME` | No | `Global AUTH` | Sender display name. |
| `OTP_LENGTH` | No | `6` | Number of OTP digits. |
| `OTP_EXPIRATION_MINUTES` | No | `5` | OTP validity window. |
| `OTP_MAX_ATTEMPTS` | No | `5` | Wrong attempts before invalidation. |
| `OTP_RESEND_COOLDOWN_SECONDS` | No | `60` | Minimum resend interval. |
| `TRUST_PROXY_HEADERS` | No | `false` | Read the first `X-Forwarded-For` value when behind a controlled proxy. |
| `TABLE_PREFIX` | No | Empty | Prefix for the owned tables (`users`, `email_verifications`, `login_verifications`) to avoid collisions with existing tables, e.g. `ga_`. |

Never commit real API keys, JWT secrets, database passwords, or other credentials.

## API reference

The following examples assume the application is mounted at `/api/v1/auth`. If using `src/index.ts` directly, remove that prefix.

### `POST /register`

Creates a user, hashes the password, stores the client IP, and sends a registration OTP.

```json
{
  "username": "alice",
  "email": "alice@example.com",
  "password": "correct horse battery staple"
}
```

The response contains `id`, `username`, `email`, and `email_verified`. It never exposes the password hash or IP address. Duplicate email and username errors return `400`.

### `POST /verify-email`

```json
{
  "email": "alice@example.com",
  "otp": "123456"
}
```

A correct code marks the account as verified. Codes are hashed in storage, expire, count failed attempts, and cannot be reused.

### `POST /resend-verification`

```json
{
  "email": "alice@example.com"
}
```

Invalidates the previous active code and sends a new one when the cooldown has elapsed.

### `POST /login`

This endpoint uses OAuth2-compatible form encoding:

```bash
curl -X POST http://localhost:8000/login \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode 'username=alice@example.com' \
  --data-urlencode 'password=correct horse battery staple'
```

A successful request returns a `challenge_id` and `otp_required: true`, but no JWT. Invalid credentials return `401`; an unverified email returns `403`.

### `POST /verify-login`

```json
{
  "challenge_id": "challenge-id-from-login",
  "otp": "123456"
}
```

A correct code updates the stored IP and returns `{ "access_token": "...", "token_type": "bearer" }`.

### `POST /resend-login-otp`

```json
{
  "challenge_id": "challenge-id-from-login"
}
```

Resends the challenge OTP when the challenge is active and the cooldown has elapsed.

### `GET /me`

Requires `Authorization: Bearer <access_token>`. The response includes only public user fields: `id`, `username`, `email`, and `email_verified`.

## Architecture

The application is intentionally split into small, typed modules:

```text
src/
├── app.ts                       Fastify app factory, routes, and plugin
├── index.ts                     Executable server entry point
├── public.ts                    Library API surface (package root export)
├── core/
│   ├── config.ts                Environment configuration
│   └── security.ts              bcrypt, OTP, and JWT helpers
├── database/
│   ├── database.ts              PostgreSQL/SQLite database adapter
│   ├── models.ts                Typed domain models
│   ├── repository.ts             Persistence operations
│   └── migrations/               PostgreSQL schema migration
├── schemas/index.ts              Zod request validation and response types
├── services/
│   ├── email-service.ts          Brevo delivery
│   ├── otp-service.ts             Registration OTP flow
│   └── login-otp-service.ts       Login 2FA flow
└── utils/ip.ts                   Client IP resolution

tests/auth.test.ts                Vitest integration and security tests
tsconfig.build.json               Build config (emits dist/ without tests)

docs/INTEGRATION.md               Canonical integration recipe
examples/host-app/                Runnable integration example
.github/workflows/ci.yml          CI: typecheck, test, build, pack, publish
```

## Database

The application initializes the required tables automatically through `Database.initialize()`. PostgreSQL uses serial IDs, timezone-aware timestamps, and partial unique indexes that enforce one active verification record per user. Tests use an isolated in-memory SQLite database with equivalent constraints. Table names respect `TABLE_PREFIX` when set.

The PostgreSQL SQL migration is also available in the repository at `src/database/migrations/001_initial.sql` for environments that require explicit migration execution.

## Security notes

Passwords are stored as bcrypt hashes. OTPs are stored as SHA-256 hashes and compared using a constant-time comparison loop. OTPs expire, are single-use, and are invalidated when a new code is issued. Login challenges are cryptographically random and JWTs expire according to configuration. The stored IP address is metadata only; it is not an authentication boundary and is not returned in API responses.

`TRUST_PROXY_HEADERS` should remain disabled unless the service is behind a reverse proxy that is controlled by the operator and overwrites `X-Forwarded-For`. The repository does not implement global rate limiting, account lockout, refresh tokens, token revocation, password reset, RBAC, or pluggable user models.

## Verification

Run the full verification suite with:

```bash
npm run typecheck
npm test
npm run build
```

The TypeScript tests cover the core OTP primitives, registration, duplicate detection, verification, resend cooldowns, unverified-login protection, password failures, login 2FA, attempt invalidation, IP update semantics, protected-user responses, bearer-token rejection, nullable IP persistence, Fastify plugin mounting, custom JWT claims, table prefixes, and wrapping an existing `pg` pool.

## License

Released under the [MIT License](LICENSE).
