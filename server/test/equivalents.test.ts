import { describe, expect, it } from "vitest";
import { type BasketLine, optimizeBasket } from "../src/basket.js";
import { cheaperSwaps, type Item, kind, packsNeeded } from "../src/equivalents.js";

const item = (id: number, name: string, brand = "", packQuantity = 1000, unit = "g"): Item => ({ id, name, brand, packQuantity, unit });
const same = (a: Item, b: Item) => kind(a) === kind(b);

describe("équivalents", () => {
  it("reconnaît le même produit malgré la marque, le format et les accents", () => {
    expect(same(item(1, "Lait demi-écrémé UHT", "Récif", 1000, "ml"), item(2, "Lait demi-écrémé UHT pack de 6", "Motu", 6000, "ml"))).toBe(true);
    expect(same(item(1, "Confiture de fraises Lagon 370 g", "Lagon"), item(2, "Confiture de fraise", "Récif"))).toBe(true);
    expect(same(item(1, "Œufs frais boîte de 12", "", 12, "piece"), item(2, "Oeufs frais x6", "", 6, "piece"))).toBe(true);
  });
  it("ne confond pas des produits différents", () => {
    expect(same(item(1, "Riz basmati"), item(2, "Riz long grain"))).toBe(false);
    expect(same(item(1, "Spaghetti"), item(2, "Spaghetti complets"))).toBe(false);
    expect(same(item(1, "Couches taille 4 x44", "", 44, "piece"), item(2, "Couches taille 5 x44", "", 44, "piece"))).toBe(false);
    expect(same(item(1, "Blender 1 L", "", 1, "piece"), item(2, "Blender 2 L", "", 1, "piece"))).toBe(false);
    expect(same(item(1, "iPhone 13 (occasion, 128 Go)", "", 1, "piece"), item(2, "iPhone 13 (128 Go)", "", 1, "piece"))).toBe(false);
  });
  it("garde au moins la même quantité", () => {
    expect(packsNeeded(6, item(1, "Lait"), item(2, "Lait", "", 6000))).toBe(1);
    expect(packsNeeded(1, item(1, "Confiture", "", 450), item(2, "Confiture", "", 370))).toBe(2);
  });

  const stores = [{ id: 1, distanceKm: null }, { id: 2, distanceKm: null }];
  const milk = item(1, "Lait", "A"), bread = item(9, "Pain"), cheap = item(2, "Lait", "B"), big = item(3, "Lait x10", "A", 10_000);
  const lines: BasketLine[] = [
    { productId: 1, quantity: 2, prices: new Map([[1, 200], [2, 210]]) },
    { productId: 9, quantity: 1, prices: new Map([[1, 100], [2, 150]]) },
  ];
  const swaps = (prices: Map<number, Map<number, number>>) =>
    cheaperSwaps([milk, bread], [cheap, big], lines, prices, stores, 0, 3, optimizeBasket(lines, stores, 0, 3));

  it("annonce exactement l'écart avec le total après échange", () => {
    const prices = new Map([[2, new Map([[1, 170], [2, 120]])], [3, new Map([[1, 1500]])]]);
    const { single, split } = swaps(prices);
    for (const [found, total] of [[single[0]!, (r: ReturnType<typeof optimizeBasket>) => r.singleStore.find((s) => s.storeId === r.bestStoreId)!.total],
      [split[0]!, (r: ReturnType<typeof optimizeBasket>) => r.split!.total]] as const) {
      const after = optimizeBasket([{ productId: found.to, quantity: found.quantity, prices: prices.get(found.to)! }, lines[1]!], stores, 0, 3);
      expect(found.total).toBe(total(after));
      expect(found.savings).toBe(total(optimizeBasket(lines, stores, 0, 3)) - total(after));
    }
    expect(single).toMatchObject([{ from: 1, to: 2, quantity: 2, savings: 110, total: 390, storeIds: [2] }]);
    expect(split).toMatchObject([{ savings: 160, total: 340 }]);
  });
  it("ne propose rien de plus cher, même avantageux au litre", () => {
    expect(swaps(new Map([[3, new Map([[1, 1500]])]]))).toEqual({ single: [], split: [] });
  });
});
