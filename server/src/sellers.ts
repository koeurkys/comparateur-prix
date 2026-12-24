import type { Db } from "./db.js";
import { effectivePrice, median } from "./prices/freshness.js";

/** Une enseigne, ou un magasin indépendant quand il n'en a pas. */
export interface Seller { key: string; name: string; chainId: number | null; storeId: number | null; stores: number }
export interface SellerPrice { seller: string; productId: number; category: string; amount: number }

export interface SellerScore {
  /** Produits dont le prix actuel est aussi connu dans une autre enseigne. */
  compared: number;
  /** Produits pour lesquels aucune autre enseigne n'est moins chère. */
  cheapest: number;
  /** Écart moyen avec le prix moyen des enseignes, en pour cent. Nul s'il y a trop peu de prix pour conclure. */
  percent: number | null;
}

const MIN_COMPARED = 5;
const MIN_COMPARED_CATEGORY = 3;
/** Une enseigne n'est classée que si elle couvre assez de produits par rapport à la mieux renseignée. */
const MIN_RELATIVE_COVERAGE = 0.5;

/**
 * Chaque produit pèse autant, cher ou non, et seuls comptent ceux vendus dans au moins deux enseignes :
 * une enseigne ne paraît pas plus chère parce qu'on y a relevé des produits plus chers.
 */
export function scoreSellers(prices: SellerPrice[], minimum = MIN_COMPARED): Map<string, SellerScore> {
  const products = new Map<number, Map<string, number[]>>();
  for (const p of prices) {
    const bySeller = products.get(p.productId) ?? new Map<string, number[]>();
    products.set(p.productId, bySeller);
    bySeller.set(p.seller, [...(bySeller.get(p.seller) ?? []), p.amount]);
  }
  const gaps = new Map<string, number[]>();
  const cheapest = new Map<string, number>();
  for (const bySeller of products.values()) {
    if (bySeller.size < 2) continue;
    const amounts = [...bySeller].map(([seller, list]) => [seller, median(list)!] as const);
    const average = amounts.reduce((sum, [, a]) => sum + a, 0) / amounts.length;
    const lowest = Math.min(...amounts.map(([, a]) => a));
    for (const [seller, amount] of amounts) {
      gaps.set(seller, [...(gaps.get(seller) ?? []), (amount / average - 1) * 100]);
      if (amount === lowest) cheapest.set(seller, (cheapest.get(seller) ?? 0) + 1);
    }
  }
  const coverage = Math.max(0, ...[...gaps.values()].map((g) => g.length));
  return new Map([...gaps].map(([seller, g]) => [seller, {
    compared: g.length, cheapest: cheapest.get(seller) ?? 0,
    percent: g.length >= Math.max(minimum, coverage * MIN_RELATIVE_COVERAGE) ? Math.round((g.reduce((a, b) => a + b, 0) / g.length) * 10) / 10 : null,
  }]));
}

export async function compareSellers(db: Db, area?: string, category?: string, now = new Date()) {
  const { rows } = await db.query(
    `SELECT cp.*, s.name AS store_name, s.chain_id, ch.name AS chain_name, r.timezone, c.slug
     FROM current_prices cp JOIN stores s ON s.id = cp.store_id JOIN regions r ON r.id = s.region_id
     JOIN products p ON p.id = cp.product_id JOIN categories c ON c.id = p.category_id LEFT JOIN chains ch ON ch.id = s.chain_id
     WHERE $1::text IS NULL OR s.area = $1`,
    [area ?? null],
  );
  const sellers = new Map<string, Seller & { storeIds: Set<number>; prices: number; promos: number }>();
  const prices: SellerPrice[] = [];
  for (const r of rows) {
    const price = effectivePrice(r, now, r.timezone);
    if (!price.current) continue;
    const key = r.chain_id ? `c${r.chain_id}` : `s${r.store_id}`;
    const seller = sellers.get(key)
      ?? { key, name: r.chain_name ?? r.store_name, chainId: r.chain_id, storeId: r.chain_id ? null : r.store_id, stores: 0, storeIds: new Set<number>(), prices: 0, promos: 0 };
    sellers.set(key, seller);
    seller.storeIds.add(r.store_id);
    if (!category || r.slug === category) {
      seller.prices++;
      if (price.promo) seller.promos++;
    }
    prices.push({ seller: key, productId: r.product_id, category: r.slug, amount: price.amount });
  }
  const byCategory = Map.groupBy(prices, (p) => p.category);
  const scores = category ? scoreSellers(byCategory.get(category) ?? [], MIN_COMPARED_CATEGORY) : scoreSellers(prices);
  const none: SellerScore = { compared: 0, cheapest: 0, percent: null };

  return {
    sellers: [...sellers.values()]
      .map(({ storeIds, ...s }) => ({ ...s, stores: storeIds.size, ...(scores.get(s.key) ?? none) }))
      .sort((a, b) => (a.percent ?? Infinity) - (b.percent ?? Infinity) || b.compared - a.compared || a.name.localeCompare(b.name)),
    /** Enseigne la moins chère de chaque rayon, quand il y a assez de prix pour le dire et qu'elle est sous la moyenne. */
    categories: [...byCategory].flatMap(([slug, list]) => {
      const ranked = [...scoreSellers(list, MIN_COMPARED_CATEGORY)].filter(([, s]) => s.percent !== null).sort((a, b) => a[1].percent! - b[1].percent!);
      return ranked.length < 2 || ranked[0]![1].percent! >= 0 ? [] : [{ slug, name: sellers.get(ranked[0]![0])!.name, percent: ranked[0]![1].percent! }];
    }),
  };
}
