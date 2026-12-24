import { buildApp } from "./app.js";
import { createPool, migrate } from "./db.js";

const db = createPool();
await migrate(db);
const app = await buildApp(db, { logger: true });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
