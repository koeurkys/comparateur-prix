import { readFile, readdir } from "node:fs/promises";
import pg from "pg";

// Les colonnes "date" restent des chaînes AAAA-MM-JJ : pas de décalage de fuseau.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export type Db = pg.Pool;
export type Queryable = Pick<pg.Pool | pg.PoolClient, "query">;

export function createPool(connectionString = process.env.DATABASE_URL): Db {
  if (!connectionString) throw new Error("DATABASE_URL n'est pas défini (voir .env.example)");
  const pool = new pg.Pool({ connectionString, max: 10 });
  pool.on("error", (err) => console.error("Connexion PostgreSQL perdue", err.message));
  return pool;
}

export async function transaction<T>(db: Db, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const migrationsDir = new URL("../migrations/", import.meta.url);

/** Applique les migrations manquantes. Un verrou évite que deux serveurs démarrent la même. */
export async function migrate(db: Db): Promise<string[]> {
  return transaction(db, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(727001)");
    await tx.query("CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
    const done = new Set((await tx.query<{ name: string }>("SELECT name FROM migrations")).rows.map((r) => r.name));
    const pending = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql") && !done.has(f)).sort();
    for (const name of pending) {
      await tx.query(await readFile(new URL(name, migrationsDir), "utf8"));
      await tx.query("INSERT INTO migrations (name) VALUES ($1)", [name]);
    }
    return pending;
  });
}
