import Fastify from "fastify";
import { authPlugin, Database } from "global-auth";

const database = new Database({ url: "sqlite://", sqliteFilename: ":memory:" });
const app = Fastify({ logger: true });

await app.register(authPlugin, {
  prefix: "/api/v1/auth",
  database,
  config: {
    JWT_SECRET: process.env.JWT_SECRET ?? "example-secret-change-me",
    SECRET_KEY: process.env.SECRET_KEY ?? "example-secret-change-me",
  },
  dependencies: {
    sendVerificationOtp: async (email, otp) => app.log.info({ email, otp }, "verification OTP (example only)"),
    sendLoginOtp: async (email, otp) => app.log.info({ email, otp }, "login OTP (example only)"),
  },
  tokenClaims: (user) => ({ email: user.email }),
});

app.get("/health", async () => ({ status: "ok" }));

const shutdown = async (): Promise<void> => {
  await app.close();
  await database.close();
};

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());

await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });
