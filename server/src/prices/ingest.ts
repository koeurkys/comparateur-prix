import type { PoolClient } from "pg";
import { type Db, transaction } from "../db.js";
import { AppError, notFound } from "../errors.js";
import { median } from "./freshness.js";

/**
 * Guichet unique des prix : formulaire, import ou agent de collecte passent tous par submitPrice.
 * Rien d'autre ne doit écrire dans price_observations ou current_prices.
 */
export interface PriceSubmission {
  productId: number;
  storeId: number;
  source: string;
  amount: number;
  isPromo?: boolean;
  regularAmount?: number | null;
  promoEndsOn?: string | null;
  observedAt: Date;
  contributedBy?: string | null;
}

export interface SubmissionResult {
  outcome: "accepted" | "confirmed" | "quarantined";
  observationId: number;
  confidence: number;
  reason: string | null;
}

/** Au-delà de ce rapport avec la référence, le prix attend une vérification humaine. */
const QUARANTINE_RATIO = 3;
/** Au-delà de celui-ci, il est accepté avec une confiance réduite. */
const SUSPICIOUS_RATIO = 1.6;
/** Une promotion annoncée à ce point sous le prix normal attend aussi une vérification. */
const PROMO_QUARANTINE_RATIO = 5;
const CONFIRMATION_BONUS = 20;
const DAY = 86_400_000;

export function assessAmount(amount: number, reference: number | null) {
  if (reference === null) return { quarantine: false, penalty: 0, reason: null };
  const ratio = Math.max(amount / reference, reference / amount);
  if (ratio >= QUARANTINE_RATIO) return { quarantine: true, penalty: 40, reason: "Prix très éloigné des prix déjà connus." };
  if (ratio >= SUSPICIOUS_RATIO) return { quarantine: false, penalty: 15, reason: "Écart important avec les prix déjà connus." };
  return { quarantine: false, penalty: 0, reason: null };
}

/** Une promotion se juge sur son prix normal : une forte remise n'est pas une erreur de saisie, sauf si elle est démesurée. */
export function assessPrice(amount: number, promoRegular: number | null, reference: number | null) {
  if (promoRegular === null) return assessAmount(amount, reference);
  if (Math.max(promoRegular, reference ?? 0) / amount >= PROMO_QUARANTINE_RATIO)
    return { quarantine: true, penalty: 40, reason: "Remise inhabituelle." };
  return assessAmount(promoRegular, reference);
}

export async function submitPrice(db: Db, s: PriceSubmission): Promise<SubmissionResult> {
  return transaction(db, async (tx) => {
    // Deux relevés simultanés du même prix sont traités l'un après l'autre.
    await tx.query("SELECT pg_advisory_xact_lock($1, $2)", [s.productId, s.storeId]);

    const source = (await tx.query("SELECT * FROM sources WHERE code = $1", [s.source])).rows[0];
    if (!source) throw notFound("Source");
    if (!source.authorized) throw new AppError(403, `La source « ${source.name} » n'est pas encore autorisée.`);
    if (!(await tx.query("SELECT 1 FROM products WHERE id = $1", [s.productId])).rowCount) throw notFound("Produit");
    const store = (
      await tx.query("SELECT r.currency FROM stores s JOIN regions r ON r.id = s.region_id WHERE s.id = $1", [s.storeId])
    ).rows[0];
    if (!store) throw notFound("Magasin");
    if (s.observedAt.getTime() > Date.now() + 60_000) throw new AppError(400, "La date du relevé est dans le futur.");
    if (s.regularAmount != null && s.regularAmount <= s.amount)
      throw new AppError(400, "Le prix hors promotion doit être plus élevé que le prix promotionnel.");

    const isPromo = s.isPromo ?? false;
    const contributor = s.contributedBy ?? null;
    const trusted = source.kind === "staff";

    // Même prix accepté depuis moins de 7 jours : répétition si c'est la même personne, confirmation sinon.
    const twins = (
      await tx.query(
        `SELECT id, confidence, contributed_by, source_id, observed_at FROM price_observations
         WHERE product_id = $1 AND store_id = $2 AND amount = $3 AND is_promo = $4 AND status = 'accepted'
           AND abs(extract(epoch FROM observed_at - $5::timestamptz)) < 7 * 86400
         ORDER BY confidence DESC, id DESC`,
        [s.productId, s.storeId, s.amount, isPromo, s.observedAt],
      )
    ).rows;
    const own = twins.filter((t) => t.source_id === source.id && t.contributed_by === contributor);
    const repeat = own.find((t) => Math.abs(s.observedAt.getTime() - t.observed_at.getTime()) < DAY);
    if (repeat) return { outcome: "confirmed", observationId: repeat.id, confidence: repeat.confidence, reason: null };
    const other = twins.find((t) => !own.includes(t));

    const reference = await referenceAmount(tx, s.productId, s.storeId, contributor);
    const check = trusted
      ? { quarantine: false, penalty: 0, reason: null }
      : assessPrice(s.amount, isPromo ? (s.regularAmount ?? null) : null, reference);
    let confidence = source.base_confidence - check.penalty;
    // Une personne déjà comptée ne peut pas faire monter la confiance en répétant son relevé.
    if (own.length) confidence = Math.max(confidence, own[0].confidence);
    else if (other) confidence = Math.max(confidence, other.confidence) + CONFIRMATION_BONUS;
    confidence = Math.min(100, Math.max(0, confidence));
    const quarantined = check.quarantine && !other;

    const observationId: number = (
      await tx.query(
        `INSERT INTO price_observations (product_id, store_id, source_id, amount, currency, is_promo, regular_amount,
           promo_ends_on, observed_at, confidence, status, review_reason, contributed_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [s.productId, s.storeId, source.id, s.amount, store.currency, isPromo,
          isPromo ? (s.regularAmount ?? null) : null, isPromo ? (s.promoEndsOn ?? null) : null, s.observedAt,
          confidence, quarantined ? "quarantined" : "accepted", check.reason, contributor],
      )
    ).rows[0].id;
    if (quarantined) return { outcome: "quarantined", observationId, confidence, reason: check.reason };

    await publish(tx, observationId);
    return { outcome: other ? "confirmed" : "accepted", observationId, confidence, reason: check.reason };
  });
}

/**
 * Référence : dernier prix normal connu dans ce magasin, sinon médiane des autres.
 * Les relevés de la personne elle-même ne comptent que s'il n'y a rien d'autre ou si l'équipe les a acceptés :
 * sinon elle pourrait amener un prix n'importe où par petites étapes.
 */
async function referenceAmount(tx: PoolClient, productId: number, storeId: number, contributor: string | null): Promise<number | null> {
  const independent = contributor === null ? [] : (await tx.query<{ store_id: number; amount: number }>(
    `SELECT DISTINCT ON (store_id) store_id, COALESCE(regular_amount, amount) AS amount FROM price_observations
     WHERE product_id = $1 AND status = 'accepted' AND (contributed_by IS DISTINCT FROM $2 OR reviewed_by IS NOT NULL)
     ORDER BY store_id, observed_at DESC, id DESC`,
    [productId, contributor],
  )).rows;
  if (independent.length) return independent.find((r) => r.store_id === storeId)?.amount ?? median(independent.map((r) => r.amount));
  const { rows } = await tx.query<{ store_id: number; amount: number }>(
    "SELECT store_id, COALESCE(regular_amount, amount) AS amount FROM current_prices WHERE product_id = $1",
    [productId],
  );
  return rows.find((r) => r.store_id === storeId)?.amount ?? median(rows.map((r) => r.amount));
}

/** Le prix courant ne recule jamais dans le temps : un relevé plus ancien n'enrichit que l'historique. */
async function publish(tx: PoolClient, observationId: number) {
  await tx.query(
    `INSERT INTO current_prices (product_id, store_id, observation_id, amount, is_promo, regular_amount, promo_ends_on,
       confidence, source_id, collected_at, last_verified_at)
     SELECT product_id, store_id, id, amount, is_promo, regular_amount, promo_ends_on, confidence, source_id,
       collected_at, observed_at
     FROM price_observations WHERE id = $1
     ON CONFLICT (product_id, store_id) DO UPDATE SET
       observation_id = excluded.observation_id, amount = excluded.amount, is_promo = excluded.is_promo,
       regular_amount = excluded.regular_amount, promo_ends_on = excluded.promo_ends_on,
       confidence = excluded.confidence, source_id = excluded.source_id,
       collected_at = excluded.collected_at, last_verified_at = excluded.last_verified_at
     WHERE excluded.last_verified_at >= current_prices.last_verified_at`,
    [observationId],
  );
}

/**
 * Une source revoit son propre prix, inchangé : on repousse seulement sa date de vérification.
 * Au bout de 7 jours, renvoie false pour qu'un nouveau relevé marque l'historique.
 */
export async function confirmPrice(db: Db, s: PriceSubmission): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE current_prices cp SET last_verified_at = $6
     FROM sources src, price_observations o
     WHERE cp.product_id = $1 AND cp.store_id = $2 AND src.id = cp.source_id AND src.code = $3 AND src.authorized
       AND o.id = cp.observation_id AND o.observed_at > $6::timestamptz - interval '7 days'
       AND cp.amount = $4 AND cp.regular_amount IS NOT DISTINCT FROM $5 AND cp.is_promo = $7 AND cp.last_verified_at <= $6`,
    [s.productId, s.storeId, s.source, s.amount, s.regularAmount ?? null, s.observedAt, s.isPromo ?? false],
  );
  return !!rowCount;
}

/** L'article n'est plus en vente : la source retire son prix courant, l'historique reste. */
export async function withdrawPrice(db: Db, productId: number, storeId: number, sourceId: number): Promise<number> {
  const { rowCount } = await db.query("DELETE FROM current_prices WHERE product_id = $1 AND store_id = $2 AND source_id = $3", [productId, storeId, sourceId]);
  return rowCount ?? 0;
}

export async function reviewPrice(db: Db, observationId: number, accept: boolean, reviewer: string) {
  return transaction(db, async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE price_observations SET status = $2, reviewed_by = $3,
         confidence = CASE WHEN $4 THEN GREATEST(confidence, 80) ELSE confidence END
       WHERE id = $1 AND status = 'quarantined'`,
      [observationId, accept ? "accepted" : "rejected", reviewer, accept],
    );
    if (!rowCount) throw notFound("Relevé en attente");
    if (accept) await publish(tx, observationId);
  });
}
