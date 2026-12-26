import { buildApp } from "./app.js";
import { removeDemo, seedDemo, seedDemoServices } from "./cli/seed-demo.js";
import { startCollecting } from "./collect/run.js";
import { SITES, TRIALS } from "./collect/sites.js";
import { createPool, migrate } from "./db.js";
import { startAlerts } from "./follows.js";
import { refreshCompanies } from "./services/companies.js";

const db = createPool();
await migrate(db);
// Sans accès à un terminal chez l'hébergeur, DEMO_DATA charge ("true") ou retire ("false") les données fictives.
const demo = (await db.query("SELECT EXISTS (SELECT 1 FROM stores WHERE is_demo) OR EXISTS (SELECT 1 FROM providers WHERE is_demo) AS loaded")).rows[0].loaded;
if (process.env.DEMO_DATA === "true" && !demo) await seedDemo(db);
// Une démonstration chargée avant l'arrivée des prestations est complétée.
if (process.env.DEMO_DATA === "true" && !(await db.query("SELECT 1 FROM providers WHERE is_demo LIMIT 1")).rowCount) await seedDemoServices(db);
if (process.env.DEMO_DATA === "false" && demo) await removeDemo(db);
const app = await buildApp(db, { logger: true });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });

// L'annuaire se met à jour après le démarrage, puis chaque jour si besoin. Un échec n'arrête pas l'application.
const refresh = () => refreshCompanies(db).then((n) => n !== null && app.log.info(`Annuaire mis à jour : ${n} entreprises`), (err) => app.log.error(err, "Annuaire non mis à jour"));
if (process.env.COMPANIES_IMPORT !== "false") {
  void refresh();
  setInterval(refresh, 86_400_000).unref();
}
// Les sites de magasins ne sont lus qu'en production : un poste de développement ne doit pas les solliciter.
const stopCollecting = process.env.NODE_ENV === "production" && process.env.COLLECT_PRICES !== "false" ? startCollecting(db, SITES, TRIALS, app.log) : null;
const stopAlerts = startAlerts(db, app.log);

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => {
    await stopCollecting?.();
    await stopAlerts();
    await app.close();
    await db.end();
    process.exit(0);
  });
