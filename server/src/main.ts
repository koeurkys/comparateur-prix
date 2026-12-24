import { buildApp } from "./app.js";
import { removeDemo, seedDemo } from "./cli/seed-demo.js";
import { createPool, migrate } from "./db.js";

const db = createPool();
await migrate(db);
// Sans accès à un terminal chez l'hébergeur, DEMO_DATA charge ("true") ou retire ("false") les données fictives.
const demo = (await db.query("SELECT EXISTS (SELECT 1 FROM stores WHERE is_demo) AS loaded")).rows[0].loaded;
if (process.env.DEMO_DATA === "true" && !demo) await seedDemo(db);
if (process.env.DEMO_DATA === "false" && demo) await removeDemo(db);
const app = await buildApp(db, { logger: true });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
