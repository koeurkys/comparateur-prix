import { createPool } from "../db.js";

// Donne les droits de l'équipe à un compte existant : npm run admin -- adresse@exemple.pf
const email = process.argv[2];
if (!email) {
  console.error("Usage : npm run admin -- adresse@exemple.pf");
  process.exit(1);
}
const db = createPool();
const { rowCount } = await db.query("UPDATE users SET role = 'admin' WHERE lower(email) = lower($1)", [email]);
console.log(rowCount ? `${email} fait maintenant partie de l'équipe.` : "Aucun compte avec cette adresse. Créez-le d'abord dans l'application.");
await db.end();
process.exit(rowCount ? 0 : 1);
