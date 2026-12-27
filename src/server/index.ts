import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { openDb } from "./db.ts";
import { startSimulator } from "./domain/orders.ts";
import { migrateAndSeed } from "./seed.ts";

const db = await openDb();
await migrateAndSeed(db);
startSimulator(db);
createApp(db, () => `http://127.0.0.1:${config.port}`).listen(config.port, () => {
  console.log(`Twiggy running on http://localhost:${config.port}  (MCP at /mcp, Genie engine: ${config.llm.apiKey ? config.llm.model : "rule engine"})`);
});
const shutdown = async () => { await db.close(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
