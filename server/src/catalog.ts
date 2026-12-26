import type { Db } from "./db.js";
import { notFound } from "./errors.js";
import { commonName, groupVariants, variantLabel } from "./variants.js";
import { effectivePrice, unitPrice, type EffectivePrice } from "./prices/freshness.js";

export interface Position { lat: number; lng: number }

export interface StorePrice extends EffectivePrice {
  storeId: number;
  storeName: string;
  chainId: number | null;
  unitPrice: number;
  confidence: number;
  source: string;
  /** Page du magasin où ce prix a été lu. */
  url: string | null;
  collectedAt: Date;
  lastVerifiedAt: Date;
  distanceKm: number | null;
}

export interface ProductSummary {
  id: number;
  gtin: string | null;
  name: string;
  brand: string;
  category: string;
  categoryName: string;
  quantity: number;
  unit: "g" | "ml" | "piece";
  imageUrl: string | null;
  isDemo: boolean;
  /** Article du magasin en ligne, commun à toutes ses teintes et contenances. */
  family: string | null;
  prices: StorePrice[];
}

export function distanceKm(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface SearchFilters {
  q?: string;
  ids?: number[];
  category?: string;
  brand?: string;
  storeId?: number;
  chainId?: number;
  area?: string;
  maxPrice?: number;
  maxDistanceKm?: number;
  /** Garde les produits dont le meilleur prix actuel est une promotion : une remise qui reste plus chère qu'ailleurs n'est pas une bonne affaire. */
  promoOnly?: boolean;
  /** Réunit les déclinaisons d'un même article. */
  grouped?: boolean;
  sort?: "relevance" | "price" | "unit_price" | "discount";
  limit?: number;
  offset?: number;
}

/**
 * Un magasin en ligne vend les teintes d'un article sur une même page, et ses contenances sur des pages dont seul
 * le format en fin de nom change : « Eau de parfum 30 ml », « Eau de parfum 100 ml ».
 */
const SIZE = String.raw`\s*\d+([.,]\d+)?\s?(ml|cl|l|g|kg)\s*$`;
const FAMILIES = `
  SELECT cp.product_id, min(cp.source_id || ' ' || CASE WHEN q.unit <> 'piece' AND normalize_text(q.name) ~ '${SIZE}'
    THEN regexp_replace(normalize_text(q.name), '${SIZE}', '') WHEN src.single_page THEN cp.external_id ELSE cp.page_url END) AS family
  FROM collected_products cp JOIN products q ON q.id = cp.product_id JOIN sources src ON src.id = cp.source_id GROUP BY cp.product_id`;
const SELECT_PRODUCT = `
  SELECT p.id, p.gtin, p.name, p.brand, p.quantity, p.unit, p.image_url, p.is_demo, c.slug, c.name AS category_name, l.family
  FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN (${FAMILIES}) l ON l.product_id = p.id`;

/** Un même code s'écrit avec plus ou moins de zéros devant, selon le lecteur : 012345678905 et 0012345678905. */
const gtinForms = (code: string) => [8, 12, 13, 14].map((length) => code.replace(/^0+/, "").padStart(length, "0"));

/** Produits retenus par le texte avant le tri par prix, qui dépend de la fraîcheur et se fait ici. */
const MAX_MATCHES = 3000;

export async function searchProducts(db: Db, f: SearchFilters, position: Position | null, now = new Date()) {
  const params: unknown[] = [];
  const where: string[] = [];
  const bind = (v: unknown) => `$${params.push(v)}`;
  let order = "p.name, p.id";

  const q = f.q?.trim();
  if (q && /^\d{8,14}$/.test(q)) where.push(`p.gtin = ANY(${bind(gtinForms(q))})`);
  else if (q) {
    const text = `normalize_text(${bind(q)})`;
    // Chaque mot doit apparaître (même au milieu d'un mot), ou l'ensemble doit ressembler au nom : « chocolta ».
    const words = q.split(/\s+/).slice(0, 8).map((w) => `p.search_text LIKE '%' || normalize_text(${bind(w.replace(/[\\%_]/g, "\\$&"))}) || '%'`);
    where.push(`((${words.join(" AND ")}) OR ${text} <% p.search_text)`);
    order = `(${words.join(" AND ")}) DESC, word_similarity(${text}, p.search_text) DESC, p.name, p.id`;
  }
  if (f.ids) where.push(`p.id = ANY(${bind(f.ids)})`);
  if (f.category) where.push(`c.slug = ${bind(f.category)}`);
  if (f.brand) where.push(`normalize_text(p.brand) = normalize_text(${bind(f.brand)})`);

  const { rows } = await db.query(
    `${SELECT_PRODUCT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ${MAX_MATCHES}`,
    params,
  );
  const prices = await loadPrices(db, rows.map((r) => r.id), position, now, f.area);
  let products = rows.map((r) => toSummary(r, prices.get(r.id) ?? []));

  const priceFilter = f.storeId || f.chainId || f.maxPrice || f.maxDistanceKm;
  if (priceFilter) {
    products = products
      .map((p) => ({
        ...p,
        prices: p.prices.filter((x) =>
          (!f.storeId || x.storeId === f.storeId)
          && (!f.chainId || x.chainId === f.chainId)
          && (!f.maxDistanceKm || (x.distanceKm !== null && x.distanceKm <= f.maxDistanceKm))
          && (!f.maxPrice || (x.current && x.amount <= f.maxPrice))),
      }))
      .filter((p) => p.prices.length > 0);
  }
  const best = (p: ProductSummary) => p.prices.find((x) => x.current);
  if (f.promoOnly) products = products.filter((p) => best(p)?.promo);
  const by = (value: (p: ProductSummary) => number | undefined) =>
    products.sort((a, b) => (value(a) ?? Infinity) - (value(b) ?? Infinity));
  if (f.sort === "price") by((p) => best(p)?.amount);
  if (f.sort === "unit_price") by((p) => best(p)?.unitPrice);
  if (f.sort === "discount") by((p) => -(best(p)?.promo?.percent ?? 0));

  const listed = f.grouped ? groupVariants(products) : products.map((p) => ({ ...p, variants: null }));
  const offset = f.offset ?? 0;
  return { total: listed.length, products: listed.slice(offset, offset + (f.limit ?? 24)) };
}

const toSummary = (r: Record<string, any>, prices: StorePrice[]): ProductSummary => ({
  id: r.id, gtin: r.gtin, name: r.name, brand: r.brand, category: r.slug, categoryName: r.category_name,
  quantity: r.quantity, unit: r.unit, imageUrl: r.image_url, isDemo: r.is_demo, family: r.family,
  prices: prices.map((p) => ({ ...p, unitPrice: unitPrice(p.amount, r.quantity, r.unit) })),
});

/** Prix par produit : d'abord les prix actuels du moins cher au plus cher, puis les autres. */
export async function loadPrices(db: Db, productIds: number[], position: Position | null, now: Date, area?: string) {
  const { rows } = await db.query(
    `SELECT cp.*, s.name AS store_name, s.chain_id, s.lat, s.lng, r.timezone, src.name AS source_name, link.page_url
     FROM current_prices cp JOIN stores s ON s.id = cp.store_id JOIN regions r ON r.id = s.region_id
     JOIN sources src ON src.id = cp.source_id
     LEFT JOIN collected_products link ON link.source_id = cp.source_id AND link.product_id = cp.product_id
     WHERE cp.product_id = ANY($1) AND ($2::text IS NULL OR s.area = $2)`,
    [productIds, area ?? null],
  );
  const result = new Map<number, StorePrice[]>();
  for (const r of rows) {
    const list = result.get(r.product_id) ?? [];
    result.set(r.product_id, list);
    list.push({
      ...effectivePrice(r, now, r.timezone),
      storeId: r.store_id, storeName: r.store_name, chainId: r.chain_id, unitPrice: 0, confidence: r.confidence, source: r.source_name, url: r.page_url,
      collectedAt: r.collected_at, lastVerifiedAt: r.last_verified_at,
      distanceKm: position && r.lat !== null && r.lng !== null ? distanceKm(position, r) : null,
    });
  }
  for (const list of result.values())
    list.sort((a, b) => Number(b.current) - Number(a.current) || a.amount - b.amount || a.storeName.localeCompare(b.storeName));
  return result;
}

export async function getProduct(db: Db, id: number, position: Position | null, area?: string): Promise<ProductSummary> {
  const { products } = await searchProducts(db, { ids: [id], area }, position);
  if (!products[0]) throw notFound("Produit");
  return products[0];
}

/** Les autres teintes ou tailles vendues sur la même page, avec leur meilleur prix actuel. */
export async function productVariants(db: Db, product: ProductSummary, area?: string) {
  if (!product.family) return [];
  const { rows } = await db.query<{ id: number }>(`SELECT product_id AS id FROM (${FAMILIES}) l WHERE family = $1`, [product.family]);
  if (rows.length < 2) return [];
  const { products } = await searchProducts(db, { ids: rows.map((r) => r.id), area, limit: 200 }, null);
  const common = commonName(products.map((p) => p.name));
  return products.map((p) => ({ id: p.id, label: variantLabel(p.name, common), amount: p.prices.find((x) => x.current)?.amount ?? null }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr", { numeric: true }));
}

/** Même catégorie, même type d'unité, nom proche, et moins cher au kilo, au litre ou à la pièce. */
export async function cheaperSimilar(db: Db, product: ProductSummary, position: Position | null, area?: string) {
  const reference = product.prices.find((p) => p.current)?.unitPrice;
  if (reference === undefined) return [];
  const { rows } = await db.query<{ id: number }>(
    `SELECT p.id FROM products p JOIN categories c ON c.id = p.category_id
     WHERE c.slug = $1 AND p.unit = $2 AND p.id <> $3 AND similarity(normalize_text(p.name), normalize_text($4)) > 0.3
     ORDER BY similarity(normalize_text(p.name), normalize_text($4)) DESC LIMIT 30`,
    [product.category, product.unit, product.id, product.name],
  );
  const { products } = await searchProducts(db, { ids: rows.map((r) => r.id), area, sort: "unit_price", limit: 30 }, position);
  return products.filter((p) => (p.prices.find((x) => x.current)?.unitPrice ?? Infinity) < reference).slice(0, 4);
}

export async function priceHistory(db: Db, productId: number, days: number, area?: string) {
  const { rows } = await db.query(
    `SELECT o.store_id AS "storeId", s.name AS "storeName", o.amount, o.is_promo AS "isPromo", o.observed_at AS "observedAt"
     FROM price_observations o JOIN stores s ON s.id = o.store_id
     WHERE o.product_id = $1 AND o.status = 'accepted' AND o.observed_at > now() - $2 * interval '1 day'
       AND ($3::text IS NULL OR s.area = $3)
     ORDER BY o.observed_at, o.id LIMIT 5000`,
    [productId, days, area ?? null],
  );
  return rows;
}
