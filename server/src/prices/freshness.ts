/**
 * Statut d'un prix, recalculé à chaque lecture : un prix vieillit sans que personne n'y touche.
 * Seuls les statuts "verified" et "recent" peuvent servir à désigner le magasin le moins cher.
 */
export type PriceStatus = "verified" | "recent" | "unverified" | "promo_expired";

export const VERIFIED_DAYS = 7;
export const RECENT_DAYS = 14;
export const VERIFIED_CONFIDENCE = 80;
export const RECENT_CONFIDENCE = 50;

const DAY = 86_400_000;

export interface StoredPrice {
  amount: number;
  is_promo: boolean;
  regular_amount: number | null;
  promo_ends_on: string | null;
  confidence: number;
  last_verified_at: Date;
}

export interface EffectivePrice {
  amount: number;
  status: PriceStatus;
  /** Vrai si le prix peut être présenté comme actuel et classé. */
  current: boolean;
  promo: { regularAmount: number | null; endsOn: string | null; percent: number | null } | null;
}

/** Date du jour dans le fuseau de la région : une promotion finit à minuit heure locale. */
export function localDate(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short" }).format(now);
}

export function effectivePrice(p: StoredPrice, now: Date, timezone: string): EffectivePrice {
  if (p.is_promo && p.promo_ends_on && p.promo_ends_on < localDate(now, timezone)) {
    // Le prix normal a pu changer depuis : on le montre comme repère, jamais comme prix actuel.
    return { amount: p.regular_amount ?? p.amount, status: "promo_expired", current: false, promo: null };
  }
  const age = (now.getTime() - p.last_verified_at.getTime()) / DAY;
  const status: PriceStatus =
    age <= VERIFIED_DAYS && p.confidence >= VERIFIED_CONFIDENCE ? "verified"
    : age <= RECENT_DAYS && p.confidence >= RECENT_CONFIDENCE ? "recent"
    : "unverified";
  return {
    amount: p.amount,
    status,
    current: status !== "unverified",
    promo: p.is_promo
      ? {
          regularAmount: p.regular_amount,
          endsOn: p.promo_ends_on,
          percent: p.regular_amount ? Math.round((1 - p.amount / p.regular_amount) * 100) : null,
        }
      : null,
  };
}

/** Prix au kilo, au litre ou à la pièce, dans la plus petite unité de la devise. */
export function unitPrice(amount: number, quantity: number, unit: string): number {
  return unit === "piece" ? amount / quantity : (amount * 1000) / quantity;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}
