import "dotenv/config";
import { createApp } from "./app.js";
import { settings } from "./core/config.js";
import { Database } from "./database/database.js";

const database = new Database();
const app = await createApp(database);

await app.listen({ host: settings.HOST, port: settings.PORT });

const shutdown = async (): Promise<void> => {
  await app.close();
  await database.close();
};

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
