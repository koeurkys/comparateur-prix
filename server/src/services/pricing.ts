export type Basis = "fixed" | "hour" | "day" | "km" | "m2" | "quote";
export type Attributes = Record<string, true | string[]>;

export interface Offer {
  id: number; tradeId: number; name: string; description: string; basis: Basis; amount: number | null;
  isMinimum: boolean; durationMinutes: number | null; attributes: Attributes; confirmedAt: Date;
}
export interface OfferFilters {
  q?: string;
  basis?: Basis;
  maxPrice?: number;
  /** Identifiant du critère, puis option voulue (ou "true" pour un critère oui/non). */
  criteria?: Record<string, string>;
}
export interface StartingPrice {
  amount: number; basis: Basis;
  /** « À partir de » : plusieurs formules correspondent, ou la formule est elle-même un prix de départ. */
  minimum: boolean;
}

/** Au-delà, un tarif non reconfirmé par le professionnel n'est plus présenté comme actuel. */
export const CONFIRMED_DAYS = 180;
export const isCurrent = (o: Pick<Offer, "confirmedAt">, now: Date) => now.getTime() - o.confirmedAt.getTime() <= CONFIRMED_DAYS * 86_400_000;

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function matches(offer: Offer, f: OfferFilters): boolean {
  if (f.basis && offer.basis !== f.basis) return false;
  if (f.maxPrice && (offer.amount === null || offer.amount > f.maxPrice)) return false;
  if (f.q && !plain(f.q).split(/\s+/).filter(Boolean).every((w) => plain(`${offer.name} ${offer.description}`).includes(w))) return false;
  return Object.entries(f.criteria ?? {}).every(([id, wanted]) => {
    const value = offer.attributes[id];
    return Array.isArray(value) ? value.includes(wanted) : value === true && wanted === "true";
  });
}

/** Le tarif le plus bas parmi des formules de même base : une heure et un forfait ne se comparent pas. */
export function startingPrice(offers: Offer[], basis?: Basis): StartingPrice | null {
  const priced = offers.filter((o) => o.amount !== null && (!basis || o.basis === basis)).sort((a, b) => a.amount! - b.amount!);
  const lowest = priced[0];
  if (!lowest) return null;
  const same = priced.filter((o) => o.basis === lowest.basis);
  return { amount: lowest.amount!, basis: lowest.basis, minimum: same.length > 1 || lowest.isMinimum };
}

export interface Candidate { id: number; offers: Offer[] }
export type Tier = "comparable" | "other_basis" | "outdated" | "quote";
export interface Ranked { id: number; offers: Offer[]; price: StartingPrice | null; tier: Tier; confirmedAt: Date }

/**
 * Classe les professionnels par prix. Seuls se suivent les tarifs de la base la plus répandue ;
 * viennent ensuite les autres bases, les tarifs trop anciens, puis les travaux sur devis.
 */
export function rankProviders(candidates: Candidate[], filters: OfferFilters, sort: "price" | "recent", now = new Date()) {
  const kept = candidates.map((c) => ({ id: c.id, offers: c.offers.filter((o) => matches(o, filters)) })).filter((c) => c.offers.length);
  const counts = new Map<Basis, number>();
  for (const c of kept)
    for (const b of new Set(c.offers.filter((o) => o.amount !== null && isCurrent(o, now)).map((o) => o.basis))) counts.set(b, (counts.get(b) ?? 0) + 1);
  const main = filters.basis ?? [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];

  const ranked = kept.map(({ id, offers }): Ranked => {
    const current = offers.filter((o) => isCurrent(o, now));
    const confirmedAt = new Date(Math.max(...offers.map((o) => o.confirmedAt.getTime())));
    const comparable = startingPrice(current, main), other = startingPrice(current), old = startingPrice(offers);
    if (comparable) return { id, offers, price: comparable, tier: "comparable", confirmedAt };
    if (other) return { id, offers, price: other, tier: "other_basis", confirmedAt };
    if (old && !current.length) return { id, offers, price: old, tier: "outdated", confirmedAt };
    return { id, offers, price: null, tier: "quote", confirmedAt };
  });
  const order: Tier[] = ["comparable", "other_basis", "outdated", "quote"];
  return ranked.sort((a, b) => sort === "recent"
    ? b.confirmedAt.getTime() - a.confirmedAt.getTime()
    : order.indexOf(a.tier) - order.indexOf(b.tier) || (a.price?.basis ?? "").localeCompare(b.price?.basis ?? "") || (a.price?.amount ?? 0) - (b.price?.amount ?? 0));
}
