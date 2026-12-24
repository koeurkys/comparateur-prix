import { createPool, migrate } from "../db.js";

const db = createPool();
const applied = await migrate(db);
console.log(applied.length ? `Migrations appliquées : ${applied.join(", ")}` : "Base déjà à jour.");
await db.end();
