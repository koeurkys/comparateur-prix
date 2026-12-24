import { pathToFileURL } from "node:url";
import { createPool, type Db, migrate, transaction } from "../db.js";

/**
 * Données de démonstration : magasins, marques et prix FICTIFS, marqués is_demo et signalés dans l'interface.
 * npm run seed:demo             charge (ou recharge) la démonstration
 * npm run seed:demo -- --remove la retire
 */
const AREA = "Tahiti";
// Positions approximatives de communes, pour que la carte et les distances aient un sens.
const STORES: [name: string, address: string, lat: number, lng: number, level: number][] = [
  ["Démo Papeete", "Magasin fictif, Papeete", -17.5390, -149.5665, 1.04],
  ["Démo Pirae", "Magasin fictif, Pirae", -17.5330, -149.5430, 0.99],
  ["Démo Faa'a", "Magasin fictif, Faa'a", -17.5560, -149.5980, 1.0],
  ["Démo Punaauia", "Magasin fictif, Punaauia", -17.6000, -149.6120, 0.97],
  ["Démo Mahina", "Magasin fictif, Mahina", -17.5140, -149.4900, 1.06],
  ["Démo Taravao", "Magasin fictif, Taravao", -17.7330, -149.3000, 1.09],
];
// Marques fictives : Récif, Motu et Lagon n'ont aucun lien avec des marques réelles.
const PRODUCTS: [name: string, brand: string, category: string, quantity: number, unit: string, price: number][] = [
  ["Riz long grain", "Récif", "epicerie-salee", 1000, "g", 240], ["Riz long grain", "Motu", "epicerie-salee", 5000, "g", 1050],
  ["Riz basmati", "Lagon", "epicerie-salee", 1000, "g", 520], ["Spaghetti", "Récif", "epicerie-salee", 500, "g", 190],
  ["Spaghetti complets", "Lagon", "epicerie-salee", 500, "g", 285], ["Huile de tournesol", "Motu", "epicerie-salee", 1000, "ml", 420],
  ["Huile d'olive vierge extra", "Lagon", "epicerie-salee", 750, "ml", 1490], ["Thon au naturel en conserve", "Récif", "epicerie-salee", 185, "g", 310],
  ["Corned-beef en conserve", "Motu", "epicerie-salee", 340, "g", 560], ["Tomates pelées en conserve", "Récif", "epicerie-salee", 400, "g", 175],
  ["Farine de blé", "Motu", "epicerie-sucree", 1000, "g", 130], ["Sucre roux", "Récif", "epicerie-sucree", 1000, "g", 215],
  ["Confiture de fraises", "Lagon", "epicerie-sucree", 370, "g", 545], ["Confiture de fraises", "Récif", "epicerie-sucree", 450, "g", 420],
  ["Chocolat noir à cuisiner", "Lagon", "epicerie-sucree", 200, "g", 480], ["Céréales au chocolat", "Motu", "epicerie-sucree", 375, "g", 790],
  ["Café moulu", "Motu", "epicerie-sucree", 250, "g", 760], ["Lait demi-écrémé UHT", "Récif", "cremerie", 1000, "ml", 145],
  ["Lait demi-écrémé UHT pack de 6", "Récif", "cremerie", 6000, "ml", 810], ["Beurre doux", "Lagon", "cremerie", 250, "g", 495],
  ["Yaourt nature x4", "Motu", "cremerie", 500, "g", 380], ["Emmental râpé", "Récif", "cremerie", 200, "g", 460],
  ["Œufs frais boîte de 12", "Motu", "cremerie", 12, "piece", 690], ["Pain de mie", "Motu", "pain", 500, "g", 430],
  ["Baguette", "Récif", "pain", 250, "g", 60], ["Tomates", "", "fruits-legumes", 1000, "g", 590],
  ["Bananes", "", "fruits-legumes", 1000, "g", 350], ["Pommes de terre", "", "fruits-legumes", 1000, "g", 290],
  ["Oignons jaunes", "", "fruits-legumes", 1000, "g", 260], ["Cuisses de poulet surgelées", "Récif", "surgeles", 2000, "g", 890],
  ["Petits pois surgelés", "Lagon", "surgeles", 1000, "g", 620], ["Steaks hachés surgelés x10", "Motu", "surgeles", 1000, "g", 1590],
  ["Eau de source", "Motu", "boissons", 1500, "ml", 110], ["Eau de source pack de 6", "Motu", "boissons", 9000, "ml", 595],
  ["Jus d'ananas", "Lagon", "boissons", 1000, "ml", 420], ["Couches taille 4 x44", "Récif", "bebe", 44, "piece", 2450],
  ["Shampoing doux", "Lagon", "hygiene", 400, "ml", 590], ["Dentifrice", "Récif", "hygiene", 75, "ml", 320],
  ["Papier toilette x12", "Motu", "hygiene", 12, "piece", 720], ["Liquide vaisselle", "Récif", "entretien", 500, "ml", 340],
  ["Lessive liquide", "Lagon", "entretien", 2000, "ml", 1650], ["Lessive liquide", "Récif", "entretien", 1500, "ml", 1090],
];

/** Générateur à graine fixe : la démonstration est la même à chaque chargement. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
const DAY = 86_400_000;
const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function removeDemo(db: Db) {
  await transaction(db, async (tx) => {
    const demo = "product_id IN (SELECT id FROM products WHERE is_demo) OR store_id IN (SELECT id FROM stores WHERE is_demo)";
    await tx.query(`DELETE FROM current_prices WHERE ${demo}`);
    await tx.query(`DELETE FROM price_observations WHERE ${demo}`);
    await tx.query("DELETE FROM list_items WHERE product_id IN (SELECT id FROM products WHERE is_demo)");
    await tx.query("DELETE FROM products WHERE is_demo");
    await tx.query("DELETE FROM stores WHERE is_demo");
    await tx.query("DELETE FROM sources WHERE code = 'demo'");
  });
}

export async function seedDemo(db: Db) {
  await removeDemo(db);
  const rand = random(42);
  await transaction(db, async (tx) => {
    const source = (await tx.query(
      "INSERT INTO sources (code, name, kind, base_confidence, authorized) VALUES ('demo', 'Démonstration (prix fictif)', 'demo', 90, true) RETURNING id")).rows[0].id;
    const stores: number[] = [];
    for (const [name, address, lat, lng] of STORES)
      stores.push((await tx.query(
        `INSERT INTO stores (region_id, name, area, address, lat, lng, is_demo)
         VALUES ((SELECT id FROM regions ORDER BY id LIMIT 1), $1, $2, $3, $4, $5, true) RETURNING id`, [name, AREA, address, lat, lng])).rows[0].id);

    // Colonnes envoyées d'un bloc : une insertion ligne à ligne serait lente sur une base distante.
    const rows: unknown[][] = [];
    const now = Date.now();
    for (const [name, brand, category, quantity, unit, base] of PRODUCTS) {
      const productId = (await tx.query(
        `INSERT INTO products (name, brand, category_id, quantity, unit, is_demo)
         VALUES ($1, $2, (SELECT id FROM categories WHERE slug = $3), $4, $5, true) RETURNING id`, [name, brand, category, quantity, unit])).rows[0].id;
      const drift = 0.02 + rand() * 0.08;
      stores.forEach((storeId, s) => {
        if (rand() < 0.12) return; // produit absent de ce magasin
        const level = STORES[s]![4] * (0.94 + rand() * 0.14);
        // Dernier relevé : souvent récent, parfois ancien, pour montrer chaque statut.
        const last = rand() < 0.68 ? rand() * 5 : rand() < 0.6 ? 8 + rand() * 5 : 20 + rand() * 30;
        const step = 14 + rand() * 7;
        const count = Math.floor((360 - last) / step);
        for (let i = count; i >= 0; i--) {
          const age = last + i * step;
          const regular = round5(base * level * (1 - drift * (age / 360)) * (0.985 + rand() * 0.03));
          const promo = rand() < (i === 0 ? 0.16 : 0.07);
          const amount = promo ? round5(regular * (0.72 + rand() * 0.15)) : regular;
          const isPromo = promo && amount < regular;
          const observed = now - age * DAY;
          rows.push([productId, storeId, amount, isPromo, isPromo ? regular : null, isPromo ? isoDay(observed + (4 + rand() * 9) * DAY) : null, new Date(observed)]);
        }
      });
    }
    const column = (i: number) => rows.map((r) => r[i]);
    await tx.query(
      `INSERT INTO price_observations (product_id, store_id, source_id, amount, currency, is_promo, regular_amount, promo_ends_on, observed_at, collected_at, confidence, status)
       SELECT p, s, $8, a, (SELECT currency FROM regions ORDER BY id LIMIT 1), pr, ra, pe, o, o, 90, 'accepted'
       FROM unnest($1::int[], $2::int[], $3::int[], $4::bool[], $5::int[], $6::date[], $7::timestamptz[]) AS t(p, s, a, pr, ra, pe, o)`,
      [0, 1, 2, 3, 4, 5, 6].map(column).concat([source]));
    await tx.query(
      `INSERT INTO current_prices
       SELECT DISTINCT ON (product_id, store_id) product_id, store_id, id, amount, is_promo, regular_amount, promo_ends_on, confidence, source_id, collected_at, observed_at
       FROM price_observations WHERE source_id = $1 ORDER BY product_id, store_id, observed_at DESC`, [source]);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = createPool();
  await migrate(db);
  if (process.argv.includes("--remove")) {
    await removeDemo(db);
    console.log("Données de démonstration retirées.");
  } else {
    await seedDemo(db);
    console.log(`Démonstration chargée : ${STORES.length} magasins et ${PRODUCTS.length} produits fictifs.`);
  }
  await db.end();
}
