# Integrating Global AUTH into an existing application

This is the canonical recipe for adding Global AUTH to a Fastify application. It is written to be followed step by step by a developer or an AI agent. A complete runnable reference is in [`examples/host-app/`](../examples/host-app/).

## Before you start

Confirm all of these before writing code:

- [ ] The host app uses **Fastify 5** and **Node.js 22+** (ESM modules).
- [ ] Global AUTH may create its own tables in the target database. It owns `users`, `email_verifications`, and `login_verifications` (all prefixable via `TABLE_PREFIX`).
- [ ] No existing table conflicts with the auth table names — or a `TABLE_PREFIX` has been chosen (e.g. `ga_`).
- [ ] A `JWT_SECRET` (and `SECRET_KEY`) will be set from the environment.
- [ ] An email delivery path is decided: provide `sendVerificationOtp` / `sendLoginOtp`, or configure Brevo.

## 1. Install

```bash
npm install global-auth
```

## 2. Create the database handle

```ts
import { Database } from "global-auth";
```

**SQLite (quick start / tests):**

```ts
const database = new Database({ url: "sqlite://", sqliteFilename: "./auth.sqlite" });
```

**PostgreSQL (production):**

```ts
const database = new Database({ url: process.env.DATABASE_URL });
```

**Reuse the host's existing `pg` pool** (no second connection pool):

```ts
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const database = Database.fromPool(pool);
```

**Avoid table collisions** when the database already has a `users` table:

```ts
const database = new Database({ url: process.env.DATABASE_URL, tablePrefix: "ga_" });
// tables: ga_users, ga_email_verifications, ga_login_verifications
```

## 3. Mount the plugin

Register it on the existing Fastify instance, ideally under a prefix:

```ts
import Fastify from "fastify";
import { authPlugin, Database } from "global-auth";

const database = new Database({ url: process.env.DATABASE_URL });
const app = Fastify();

await app.register(authPlugin, {
  prefix: "/api/v1/auth",
  database,
  dependencies: {
    sendVerificationOtp: async (email, otp) => { /* send verification code */ },
    sendLoginOtp: async (email, otp) => { /* send login code */ },
  },
});
```

The plugin creates the tables (idempotent `CREATE TABLE IF NOT EXISTS`) and registers these routes under the prefix:

| Route | Purpose |
|---|---|
| `POST /register` | Create a user and send a verification OTP |
| `POST /verify-email` | Verify the email with the OTP |
| `POST /resend-verification` | Resend the verification OTP (cooldown enforced) |
| `POST /login` | Password check; returns a `challenge_id`, never a token |
| `POST /verify-login` | Verify the login OTP; returns the JWT |
| `POST /resend-login-otp` | Resend the login OTP (cooldown enforced) |
| `GET /me` | Return the authenticated user (Bearer token) |

### Alternative: standalone factory

```ts
import { createApp, Database } from "global-auth";

const database = new Database({ url: process.env.DATABASE_URL });
const app = await createApp(database, {
  sendVerificationOtp: async (email, otp) => { /* ... */ },
  sendLoginOtp: async (email, otp) => { /* ... */ },
});
```

## 4. Email delivery

Provide both sender functions, or omit them to use the built-in Brevo sender (set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, and optionally `BREVO_SENDER_NAME`).

```ts
await app.register(authPlugin, {
  database,
  dependencies: {
    sendVerificationOtp: async (email, otp) => {
      // log/queue/send the code
    },
    sendLoginOtp: async (email, otp) => {
      // log/queue/send the code
    },
  },
});
```

Never log OTP codes in production.

## 5. Configuration

Environment variables are read once at module load. Per-instance overrides go through the `config` option:

```ts
await app.register(authPlugin, {
  database,
  config: {
    JWT_SECRET: process.env.JWT_SECRET,
    SECRET_KEY: process.env.SECRET_KEY,
    TRUST_PROXY_HEADERS: true, // only behind a controlled reverse proxy
    OTP_LENGTH: 8,
  },
});
```

All options are documented in the README configuration table. Configuration is process-global; multiple instances in one process must share the same configuration.

## 6. Custom JWT claims

Add fields to the issued access token with `tokenClaims`:

```ts
await app.register(authPlugin, {
  database,
  tokenClaims: (user) => ({ role: user.email === "admin@example.com" ? "admin" : "user" }),
});
```

The `sub` claim is always set to the user id.

## 7. Protect your own routes

Global AUTH exports `decodeAccessToken` for validating tokens issued by the login flow. Use it in a Fastify `preHandler` to protect routes outside the auth prefix:

```ts
import type { FastifyRequest, FastifyReply } from "fastify";
import { decodeAccessToken } from "global-auth";

const requireAuth = async (request: FastifyRequest, reply: FastifyReply) => {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!token || !decodeAccessToken(token)) {
    return reply.code(401).send({ detail: "Not authenticated" });
  }
};

app.get("/dashboard", { preHandler: requireAuth }, async (request, reply) => {
  return { message: "Welcome" };
});
```

## 8. Bring existing users in (one-time migration)

Global AUTH owns its `users` table. To let existing accounts log in, insert them with `email_verified = TRUE` and an already-bcrypt-hashed password. Postgres example:

```sql
INSERT INTO users (username, email, hashed_password, email_verified, ip_address)
SELECT username, email, password_hash, TRUE, NULL
FROM legacy_users
WHERE email IS NOT NULL;
```

Notes:

- `password_hash` must be a bcrypt hash compatible with bcryptjs (`$2a$`/`$2b$` prefixes). Plain-text or non-bcrypt hashes must be re-hashed before import.
- If the target table is prefixed, use the prefixed name (`ga_users`).
- Existing users skip email verification; they can go straight to `POST /login` → `POST /verify-login`.

## 9. Verify the integration

With the app running, exercise the full flow:

```bash
# register (replace with your prefix)
curl -X POST http://localhost:3000/api/v1/auth/register \
  -H 'content-type: application/json' \
  -d '{"username":"alice","email":"alice@example.com","password":"secret-pass-123"}'

# confirm the OTP from your email provider, then:
curl -X POST http://localhost:3000/api/v1/auth/verify-email \
  -H 'content-type: application/json' \
  -d '{"email":"alice@example.com","otp":"123456"}'

# login (OAuth2 form encoding)
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode 'username=alice@example.com' \
  --data-urlencode 'password=secret-pass-123'

# verify the login OTP -> returns the access token
curl -X POST http://localhost:3000/api/v1/auth/verify-login \
  -H 'content-type: application/json' \
  -d '{"challenge_id":"<challenge-id>","otp":"123456"}'

# use the token
curl http://localhost:3000/api/v1/auth/me \
  -H 'Authorization: Bearer <access_token>'
```

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `401 Invalid email or password` | Wrong credentials | Verify email/password path |
| `403 Email verification required` | User not verified | Complete `POST /verify-email` |
| `400 Email already exists` | Duplicate registration | Treat as success or return a friendly message |
| `502 Unable to send...` | Email provider rejected/aborted | Fix sender config or the `dependencies` implementation |
| Tables not created | Wrong database URL / permissions | Check `DATABASE_URL` and grants; run `src/database/migrations/001_initial.sql` manually |
| "already exists" SQL error at boot | `users`/`login_verifications` collision with host tables | Set `tablePrefix` / `TABLE_PREFIX` |
| JWT invalid in host middleware | Wrong `JWT_SECRET` / algorithm | Match `config` used at login |

## Rules for agents

1. Install `global-auth`; do not vendor or edit its source.
2. Never hardcode `JWT_SECRET`, `SECRET_KEY`, or database passwords.
3. Never log OTP codes or password hashes.
4. Use `TABLE_PREFIX` when the host database already has `users`.
5. After integrating, run the host app's typecheck and tests, and exercise the register → verify → login → `/me` flow.
