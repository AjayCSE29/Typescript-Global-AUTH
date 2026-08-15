# Global AUTH host app example

A minimal Fastify application that demonstrates a real `global-auth` integration: plugin registration, table creation, email delivery stubs, a route prefix, and JWT claims. Auth routes are mounted at `/api/v1/auth`.

## Prerequisites

- Node.js 22+
- The `global-auth` package must be built first (the example consumes the published entry point):

```bash
cd ../..
npm install
npm run build
```

## Run

```bash
npm install
npm run dev
```

The server listens on `http://localhost:3000` (override with `PORT`). OTP codes are printed to the console so the flow can be exercised manually — this is a development example and must not be done in production.

## Test

```bash
npm test
```

The test performs the full flow against the installed package: register → verify email → login → verify login → `GET /me`.

## Env vars

| Variable | Required | Default | Description |
|---|---:|---:|---|
| `PORT` | No | `3000` | Listen port. |
| `JWT_SECRET` | No | `example-secret-change-me` | JWT signing secret. |
| `SECRET_KEY` | No | `example-secret-change-me` | General application secret. |

See [`docs/INTEGRATION.md`](../../docs/INTEGRATION.md) for the full integration recipe.
