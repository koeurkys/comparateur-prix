import { median } from "./prices/freshness.js";

/** Calcul du panier, sans accès à la base : facile à tester et à remplacer. */
export interface BasketLine {
  productId: number;
  quantity: number;
  /** Prix actuels seulement (vérifiés ou récents), par magasin. */
  prices: Map<number, number>;
}
export interface BasketStore {
  id: number;
  /** Aller simple depuis l'utilisateur, si sa position est connue. */
  distanceKm: number | null;
}

export interface StoreEstimate {
  storeId: number;
  /** Somme des prix réellement connus dans ce magasin. */
  knownTotal: number;
  /** Part estimée avec la médiane des autres magasins. */
  estimatedTotal: number;
  knownCount: number;
  estimatedProductIds: number[];
  travelCost: number;
  total: number;
}
export interface SplitPlan {
  stores: { storeId: number; productIds: number[]; subtotal: number }[];
  itemsTotal: number;
  travelCost: number;
  total: number;
}
export interface BasketResult {
  singleStore: StoreEstimate[];
  bestStoreId: number | null;
  split: SplitPlan | null;
  /** Écart entre les deux modes sur les seuls produits dont le prix est connu dans les deux. */
  splitSavings: number | null;
  unpricedProductIds: number[];
  travelIncluded: boolean;
}

/** Un magasin n'est recommandé que s'il couvre presque autant de produits que le mieux renseigné. */
const MIN_RELATIVE_COVERAGE = 0.8;
/** Magasins examinés pour la répartition : au-delà, le nombre de combinaisons explose sans gain réel. */
const MAX_CANDIDATES = 15;

export function optimizeBasket(
  lines: BasketLine[], stores: BasketStore[], costPerKm: number, maxStores = 3,
): BasketResult {
  const priced = lines.filter((l) => l.prices.size > 0);
  const travelIncluded = costPerKm > 0 && stores.some((s) => s.distanceKm !== null);
  const travel = new Map(stores.map((s) => [s.id, travelIncluded && s.distanceKm !== null ? Math.round(s.distanceKm * 2 * costPerKm) : 0]));

  const singleStore = stores
    .map((s): StoreEstimate => {
      let knownTotal = 0, estimatedTotal = 0, knownCount = 0;
      const estimatedProductIds: number[] = [];
      for (const l of priced) {
        const price = l.prices.get(s.id);
        if (price !== undefined) {
          knownTotal += price * l.quantity;
          knownCount++;
        } else {
          estimatedTotal += median([...l.prices.values()])! * l.quantity;
          estimatedProductIds.push(l.productId);
        }
      }
      const travelCost = travel.get(s.id)!;
      return { storeId: s.id, knownTotal, estimatedTotal, knownCount, estimatedProductIds, travelCost, total: knownTotal + estimatedTotal + travelCost };
    })
    .filter((e) => e.knownCount > 0)
    .sort((a, b) => a.total - b.total || b.knownCount - a.knownCount);

  const coverage = Math.max(0, ...singleStore.map((e) => e.knownCount));
  const best = singleStore.find((e) => e.knownCount >= coverage * MIN_RELATIVE_COVERAGE) ?? null;
  const split = bestSplit(priced, singleStore, travel, maxStores);

  let splitSavings: number | null = null;
  if (best && split) {
    const byStore = new Map(split.stores.flatMap((s) => s.productIds.map((p) => [p, s.storeId] as const)));
    splitSavings = best.travelCost - split.travelCost;
    for (const l of priced) {
      const there = l.prices.get(best.storeId), here = l.prices.get(byStore.get(l.productId) ?? -1);
      if (there !== undefined && here !== undefined) splitSavings += (there - here) * l.quantity;
    }
  }
  return {
    singleStore, bestStoreId: best?.storeId ?? null, split, splitSavings,
    unpricedProductIds: lines.filter((l) => l.prices.size === 0).map((l) => l.productId),
    travelIncluded,
  };
}

/** Essaie toutes les combinaisons de 1 à maxStores magasins : d'abord la couverture, puis le coût. */
function bestSplit(lines: BasketLine[], ranked: StoreEstimate[], travel: Map<number, number>, maxStores: number): SplitPlan | null {
  if (!lines.length) return null;
  const candidates = [...ranked].sort((a, b) => b.knownCount - a.knownCount || a.total - b.total).slice(0, MAX_CANDIDATES).map((e) => e.storeId);
  let best: { ids: number[]; covered: number; total: number } | null = null;

  const evaluate = (ids: number[]) => {
    let covered = 0, total = ids.reduce((sum, id) => sum + travel.get(id)!, 0);
    for (const l of lines) {
      const min = Math.min(...ids.map((id) => l.prices.get(id) ?? Infinity));
      if (min < Infinity) { covered++; total += min * l.quantity; }
    }
    // À égalité, moins de magasins : les combinaisons les plus courtes sont examinées en premier.
    if (!best || covered > best.covered || (covered === best.covered && total < best.total)) best = { ids, covered, total };
  };
  const combine = (size: number, from: number, ids: number[]) => {
    if (ids.length === size) return evaluate(ids);
    for (let i = from; i < candidates.length; i++) combine(size, i + 1, [...ids, candidates[i]!]);
  };
  for (let size = 1; size <= Math.min(maxStores, candidates.length); size++) combine(size, 0, []);
  if (!best) return null;

  const { ids } = best as { ids: number[] };
  const groups = new Map(ids.map((id) => [id, { storeId: id, productIds: [] as number[], subtotal: 0 }]));
  for (const l of lines) {
    let store: number | null = null;
    for (const id of ids) {
      const p = l.prices.get(id);
      if (p !== undefined && (store === null || p < l.prices.get(store)!)) store = id;
    }
    if (store === null) continue;
    const g = groups.get(store)!;
    g.productIds.push(l.productId);
    g.subtotal += l.prices.get(store)! * l.quantity;
  }
  const used = [...groups.values()].filter((g) => g.productIds.length);
  const itemsTotal = used.reduce((s, g) => s + g.subtotal, 0);
  const travelCost = used.reduce((s, g) => s + travel.get(g.storeId)!, 0);
  return { stores: used, itemsTotal, travelCost, total: itemsTotal + travelCost };
}
