import { type BasketLine, type BasketResult, type BasketStore, optimizeBasket } from "./basket.js";

export interface Item { id: number; name: string; brand: string; packQuantity: number; unit: string }

const plain = (s: string) => s.toLowerCase().replace(/œ/g, "oe").normalize("NFD").replace(/\p{M}/gu, "");
const words = (s: string) => plain(s).match(/[a-z\d]+/g) ?? [];
const SMALL_WORDS = new Set(["a", "au", "aux", "d", "de", "des", "du", "en", "et", "l", "la", "le", "les"]);

/**
 * Ce qu'est le produit, sans sa marque ni son format : « Lait demi-écrémé UHT pack de 6 » et « Lait demi-écrémé UHT »
 * ont la même clé. « Riz basmati » et « Riz long grain » n'ont pas la même : dans le doute, on ne propose rien.
 */
export function kind(item: Pick<Item, "name" | "brand" | "unit">): string {
  let name = plain(item.name).replace(/\b(pack|lot|boite|paquet|sachet) de \d+\b|\bx ?\d+\b/g, " ");
  // Vendu à la pièce, un poids ou un volume dans le nom décrit l'article : un blender de 1 L n'est pas un blender de 2 L.
  if (item.unit !== "piece") name = name.replace(/\b\d+([.,]\d+)?\s?(ml|cl|l|g|kg)\b/g, " ");
  const brand = new Set(words(item.brand));
  const kept = words(name).filter((w) => !SMALL_WORDS.has(w) && !brand.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
  return [...new Set(kept)].sort().join(" ");
}

/** Nombre de paquets à prendre pour avoir au moins autant de produit. */
export const packsNeeded = (quantity: number, from: Item, to: Item) => Math.ceil((quantity * from.packQuantity) / to.packQuantity - 1e-9);

export interface Swap { from: number; to: number; quantity: number; savings: number; total: number; storeIds: number[] }

/** Chaque essai recalcule tout le panier : plus la liste est longue, moins on en fait, en gardant les plus prometteurs. */
const maxTrials = (lineCount: number) => Math.min(40, Math.max(10, Math.floor(1200 / lineCount)));
const MAX_SWAPS = 5;

/**
 * Échanges qui font baisser le total. Le panier entier est recalculé pour chacun, trajets compris :
 * l'économie annoncée est exactement l'écart entre le total affiché et celui obtenu après l'échange.
 */
export function cheaperSwaps(
  items: Item[], candidates: Item[], lines: BasketLine[], candidatePrices: Map<number, Map<number, number>>,
  stores: BasketStore[], costPerKm: number, maxStores: number, before: BasketResult,
): { single: Swap[]; split: Swap[] } {
  const byKind = new Map<string, Item[]>();
  for (const c of candidates) {
    const key = `${c.unit} ${kind(c)}`;
    byKind.set(key, [...(byKind.get(key) ?? []), c]);
  }
  const lowest = (prices: Map<number, number>) => Math.min(...prices.values());
  const trials = lines.flatMap((line) => {
    const item = items.find((i) => i.id === line.productId);
    if (!item || !line.prices.size || !kind(item)) return [];
    return (byKind.get(`${item.unit} ${kind(item)}`) ?? []).flatMap((c) => {
      const prices = candidatePrices.get(c.id), quantity = packsNeeded(line.quantity, item, c);
      if (!prices?.size || quantity > 999) return [];
      return [{ line, swapped: { productId: c.id, quantity, prices }, gain: lowest(line.prices) * line.quantity - lowest(prices) * quantity }];
    });
  }).sort((a, b) => b.gain - a.gain).slice(0, maxTrials(lines.length));

  const single = new Map<number, Swap>(), split = new Map<number, Swap>();
  const keep = (map: Map<number, Swap>, swap: Swap) => {
    if (swap.savings > 0 && swap.savings > (map.get(swap.from)?.savings ?? 0)) map.set(swap.from, swap);
  };
  const bestStore = (r: BasketResult) => r.singleStore.find((s) => s.storeId === r.bestStoreId);
  const covered = (r: BasketResult) => r.split?.stores.reduce((n, s) => n + s.productIds.length, 0) ?? 0;

  for (const { line, swapped } of trials) {
    const after = optimizeBasket(lines.map((l) => (l === line ? swapped : l)), stores, costPerKm, maxStores);
    const swap = { from: line.productId, to: swapped.productId, quantity: swapped.quantity };
    const a = bestStore(before), b = bestStore(after);
    // Les deux prix doivent être connus là où l'on achète, et le reste du panier aussi bien connu qu'avant.
    if (a && b && b.knownCount >= a.knownCount && line.prices.has(a.storeId) && swapped.prices.has(b.storeId))
      keep(single, { ...swap, savings: a.total - b.total, total: b.total, storeIds: [b.storeId] });
    if (before.split && after.split && covered(after) >= covered(before) && after.split.stores.some((s) => s.productIds.includes(swapped.productId))
      && before.split.stores.some((s) => s.productIds.includes(line.productId)))
      keep(split, { ...swap, savings: before.split.total - after.split.total, total: after.split.total, storeIds: after.split.stores.map((s) => s.storeId) });
  }
  const top = (map: Map<number, Swap>) => [...map.values()].sort((x, y) => y.savings - x.savings).slice(0, MAX_SWAPS);
  return { single: top(single), split: top(split) };
}
