import { describe, expect, it } from "vitest";
import { optimizeBasket } from "../src/basket.js";
import { effectivePrice, median, unitPrice } from "../src/prices/freshness.js";
import { assessAmount } from "../src/prices/ingest.js";
import { rankProviders, type Offer } from "../src/services/pricing.js";
import { scoreSellers } from "../src/sellers.js";

const now = new Date("2026-12-24T09:00:00Z"); // 23 décembre, 23 h à Tahiti
const TZ = "Pacific/Tahiti";
const price = (over = {}) => ({
  amount: 100, is_promo: false, regular_amount: null, promo_ends_on: null, confidence: 90,
  last_verified_at: new Date(now.getTime() - 2 * 86_400_000), ...over,
});
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("statut d'un prix", () => {
  it.each([
    [price(), "verified", true],
    [price({ confidence: 60 }), "recent", true],
    [price({ last_verified_at: daysAgo(10) }), "recent", true],
    [price({ last_verified_at: daysAgo(15) }), "unverified", false],
    [price({ confidence: 45 }), "unverified", false],
  ])("cas %#", (p, status, current) => {
    expect(effectivePrice(p, now, TZ)).toMatchObject({ status, current });
  });

  it("une promotion se termine à minuit heure locale, puis n'est plus un prix actuel", () => {
    const promo = price({ amount: 80, is_promo: true, regular_amount: 100 });
    expect(effectivePrice({ ...promo, promo_ends_on: "2026-12-23" }, now, TZ)).toMatchObject({ amount: 80, current: true, promo: { percent: 20 } });
    expect(effectivePrice({ ...promo, promo_ends_on: "2026-12-22" }, now, TZ)).toMatchObject({ amount: 100, status: "promo_expired", current: false, promo: null });
  });
});

it("calcule le prix à l'unité et la médiane", () => {
  expect(unitPrice(240, 500, "g")).toBe(480);
  expect(unitPrice(690, 12, "piece")).toBe(57.5);
  expect(median([300, 100, 200])).toBe(200);
  expect(median([])).toBeNull();
});

it("repère les prix aberrants", () => {
  expect(assessAmount(100, null).quarantine).toBe(false);
  expect(assessAmount(1000, 100).quarantine).toBe(true);
  expect(assessAmount(20, 100).quarantine).toBe(true);
  expect(assessAmount(170, 100)).toMatchObject({ quarantine: false, penalty: 15 });
  expect(assessAmount(120, 100).penalty).toBe(0);
});

describe("panier", () => {
  const line = (productId: number, prices: Record<number, number>, quantity = 1) => ({
    productId, quantity, prices: new Map(Object.entries(prices).map(([k, v]) => [Number(k), v])),
  });
  const store = (id: number, distanceKm: number | null = null) => ({ id, distanceKm });

  it("compare un seul magasin et la répartition", () => {
    const r = optimizeBasket([line(1, { 1: 100, 2: 150 }, 2), line(2, { 1: 300, 2: 200 })], [store(1), store(2)], 0);
    expect(r.bestStoreId).toBe(1);
    expect(r.singleStore[0]).toMatchObject({ total: 500, estimatedTotal: 0 });
    expect(r.split).toMatchObject({ total: 400 });
    expect(r.splitSavings).toBe(100);
  });
  it("renonce à un second magasin si le trajet coûte plus que l'économie", () => {
    const lines = [line(1, { 1: 100, 2: 150 }), line(2, { 1: 300, 2: 200 })];
    const r = optimizeBasket(lines, [store(1, 1), store(2, 10)], 50);
    expect(r.split!.stores.map((s) => s.storeId)).toEqual([1]);
    expect(r.split!.total).toBe(500);
    expect(r.splitSavings).toBe(0);
  });
  it("sépare le connu de l'estimé et ne recommande pas un magasin presque vide", () => {
    const lines = [1, 2, 3, 4].map((id) => line(id, id === 1 ? { 1: 100, 2: 10 } : { 1: 100 }));
    const r = optimizeBasket(lines, [store(1), store(2)], 0);
    const second = r.singleStore.find((s) => s.storeId === 2)!;
    expect(second).toMatchObject({ knownTotal: 10, estimatedTotal: 300, estimatedProductIds: [2, 3, 4] });
    expect(r.bestStoreId).toBe(1);
  });
  it("signale les produits sans prix au lieu de les compter à zéro", () => {
    const r = optimizeBasket([line(1, {}), line(2, { 1: 50 })], [store(1)], 0);
    expect(r.unpricedProductIds).toEqual([1]);
    expect(optimizeBasket([line(1, {})], [store(1)], 0)).toMatchObject({ bestStoreId: null, split: null });
  });
});

describe("comparaison des enseignes", () => {
  const row = (seller: string, productId: number, amount: number) => ({ seller, productId, amount, category: "pain" });
  const products = [1, 2, 3, 4, 5];

  it("compare produit par produit, sans pénaliser l'enseigne où l'on a relevé des produits chers", () => {
    const scores = scoreSellers([
      ...products.flatMap((p) => [row("A", p, 90 * p), row("B", p, 110 * p)]),
      row("A", 99, 50_000), // introuvable ailleurs : ignoré
    ]);
    expect(scores.get("A")).toEqual({ compared: 5, cheapest: 5, percent: -10 });
    expect(scores.get("B")).toEqual({ compared: 5, cheapest: 0, percent: 10 });
  });

  it("ne classe pas une enseigne dont on connaît trop peu de prix", () => {
    const scores = scoreSellers([...products.flatMap((p) => [row("A", p, 100), row("B", p, 100)]), row("C", 1, 10)]);
    expect(scores.get("C")).toMatchObject({ compared: 1, percent: null });
  });

  it("compte une seule fois une enseigne qui a plusieurs magasins", () => {
    const scores = scoreSellers(products.flatMap((p) => [row("A", p, 100), row("A", p, 100), row("A", p, 100), row("B", p, 300)]));
    expect(scores.get("A")!.percent).toBe(-50);
  });
});

describe("prix des prestations", () => {
  let n = 0;
  const offer = (amount: number | null, over: Partial<Offer> = {}): Offer => ({
    id: ++n, tradeId: 1, name: "Coupe", description: "", basis: amount === null ? "quote" : "fixed", amount, isMinimum: false,
    durationMinutes: null, attributes: {}, confirmedAt: daysAgo(1), ...over,
  });
  const rank = (candidates: Offer[][], filters = {}) =>
    rankProviders(candidates.map((offers, i) => ({ id: i + 1, offers })), filters, "price", now);

  it("affiche « à partir de » le moins cher quand plusieurs formules existent", () => {
    expect(rank([[offer(4500), offer(2500)]])[0]!.price).toEqual({ amount: 2500, basis: "fixed", minimum: true });
    expect(rank([[offer(4500)]])[0]!.price).toEqual({ amount: 4500, basis: "fixed", minimum: false });
  });

  it("recalcule ce minimum sur les seules formules qui correspondent aux filtres", () => {
    const salon = [offer(1800, { attributes: { 1: ["Enfant"] } }), offer(5000, { attributes: { 1: ["Femme"], 2: true } }), offer(7000, { name: "Couleur", attributes: { 1: ["Femme"] } })];
    expect(rank([salon], { criteria: { 1: "Femme" } })[0]!.price).toMatchObject({ amount: 5000, minimum: true });
    expect(rank([salon], { criteria: { 1: "Femme", 2: "true" } })[0]!.price).toMatchObject({ amount: 5000, minimum: false });
    expect(rank([salon], { q: "COULEUR" })[0]!.price).toMatchObject({ amount: 7000 });
    expect(rank([salon], { criteria: { 1: "Homme" } })).toEqual([]);
  });

  it("ne mélange pas les bases, les tarifs anciens et les devis dans le classement", () => {
    const result = rank([[offer(null)], [offer(10, { confirmedAt: daysAgo(200) })], [offer(100, { basis: "hour" })], [offer(900)], [offer(800)]]);
    expect(result.map((r) => [r.id, r.tier])).toEqual([[5, "comparable"], [4, "comparable"], [3, "other_basis"], [2, "outdated"], [1, "quote"]]);
  });
});
