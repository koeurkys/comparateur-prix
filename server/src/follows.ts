import * as webpush from "web-push";
import { searchProducts, type StorePrice } from "./catalog.js";
import { type Db, transaction } from "./db.js";
import { AppError, notFound } from "./errors.js";
import { upcomingEvents } from "./events.js";
import { localDate } from "./prices/freshness.js";

const MAX_FOLLOWS = 200;
const MAX_DEVICES = 10;
/** En dessous, une hausse n'est pas signalée. */
const RISE_RATIO = 1.05;
export const REMIND_DAYS = 14;

/** Seul un prix vérifié sert de référence ou déclenche une alerte. La liste est déjà triée du moins cher au plus cher. */
const verified = (prices: StorePrice[]) => prices.find((p) => p.status === "verified");

export async function follow(db: Db, userId: string, productId: number, area: string, target: number | null) {
  const product = (await searchProducts(db, { ids: [productId], area }, null)).products[0];
  if (!product) throw notFound("Produit");
  const best = verified(product.prices);
  await transaction(db, async (tx) => {
    await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const { count } = (await tx.query("SELECT count(*) FROM follows WHERE user_id = $1 AND product_id <> $2", [userId, productId])).rows[0];
    if (count >= MAX_FOLLOWS) throw new AppError(409, `Vous suivez déjà ${MAX_FOLLOWS} produits. Retirez-en un pour continuer.`);
    await tx.query(
      `INSERT INTO follows (user_id, product_id, area, target_amount, last_amount, last_store_id) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id, product_id) DO UPDATE SET area = excluded.area, target_amount = excluded.target_amount,
         last_amount = excluded.last_amount, last_store_id = excluded.last_store_id`,
      [userId, productId, area, target, best?.amount ?? null, best?.storeId ?? null]);
  });
}

export async function unfollow(db: Db, userId: string, productId: number) {
  await db.query("DELETE FROM follows WHERE user_id = $1 AND product_id = $2", [userId, productId]);
}

export async function myFollows(db: Db, userId: string) {
  const { rows } = await db.query("SELECT product_id, area, target_amount FROM follows WHERE user_id = $1 ORDER BY created_at DESC", [userId]);
  const areas = [...new Set(rows.map((r) => r.area as string))];
  const found = new Map((await Promise.all(areas.map(async (area) => {
    const ids = rows.filter((r) => r.area === area).map((r) => r.product_id as number);
    return (await searchProducts(db, { ids, area, limit: ids.length }, null)).products;
  }))).flat().map((p) => [p.id, p]));
  return rows.map((r) => ({ productId: r.product_id as number, area: r.area as string, target: r.target_amount as number | null, product: found.get(r.product_id)! }));
}

interface Message { id: number; userId: string; title: string; body: string; url: string }
const MESSAGE = `id, user_id AS "userId", title, body, url`;

/** Compare chaque produit suivi à son dernier prix connu. Renvoie les messages à pousser sur les appareils. */
export async function checkFollows(db: Db): Promise<Message[]> {
  const region = (await db.query("SELECT currency, currency_decimals FROM regions ORDER BY id LIMIT 1")).rows[0];
  const money = (n: number) => region.currency === "XPF" ? `${new Intl.NumberFormat("fr-FR").format(n)}\u00a0F`
    : new Intl.NumberFormat("fr-FR", { style: "currency", currency: region.currency }).format(n / 10 ** region.currency_decimals);
  const messages: Message[] = [];
  for (const { area } of (await db.query("SELECT DISTINCT area FROM follows")).rows) {
    const follows = (await db.query("SELECT * FROM follows WHERE area = $1", [area])).rows;
    const ids = [...new Set(follows.map((f) => f.product_id as number))];
    const products = new Map<number, { name: string; prices: StorePrice[] }>();
    for (let i = 0; i < ids.length; i += 500)
      for (const p of (await searchProducts(db, { ids: ids.slice(i, i + 500), area, limit: 500 }, null)).products) products.set(p.id, p);

    for (const f of follows) {
      const product = products.get(f.product_id);
      const best = product && verified(product.prices);
      if (!product || !best || (best.amount === f.last_amount && best.storeId === f.last_store_id)) continue;
      const before: number | null = f.last_amount;
      if (before !== null && best.amount >= before) {
        // Le magasin le moins cher n'a pas été revu récemment : son prix n'a pas forcément monté.
        const last = product.prices.find((p) => p.storeId === f.last_store_id);
        if (last && last.status !== "verified" && last.status !== "promo_expired") continue;
      }
      const drop = before !== null && best.amount < before && (f.target_amount === null || best.amount <= f.target_amount);
      const rise = before !== null && f.target_amount === null && best.amount >= before * RISE_RATIO;
      const { rows } = await db.query<Message>(
        `WITH moved AS (
           UPDATE follows SET last_amount = $3, last_store_id = $4
           WHERE user_id = $1 AND product_id = $2 AND last_amount IS NOT DISTINCT FROM $5 AND last_store_id IS NOT DISTINCT FROM $6 RETURNING 1)
         INSERT INTO notifications (user_id, kind, title, body, url)
         SELECT $1, $7, $8, $9, $10 FROM moved WHERE $11 RETURNING ${MESSAGE}`,
        [f.user_id, f.product_id, best.amount, best.storeId, before, f.last_store_id, drop ? "drop" : "rise",
          `${product.name} : ${money(best.amount)}`,
          `${drop ? "En baisse" : "En hausse"} chez ${best.storeName}. Le meilleur prix était de ${money(before ?? best.amount)}.`,
          `/produit/${f.product_id}`, drop || rise]);
      if (drop) messages.push(...rows);
    }
  }
  return messages;
}

/** Rappel unique, deux semaines avant chaque événement, aux personnes qui l'ont demandé. */
export async function remindEvents(db: Db, now = new Date()): Promise<Message[]> {
  const today = localDate(now, (await db.query("SELECT timezone FROM regions ORDER BY id LIMIT 1")).rows[0].timezone);
  const soon = (await upcomingEvents(db, today, REMIND_DAYS)).filter((e) => e.startsOn > today);
  const messages: Message[] = [];
  for (const e of soon) {
    const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(e.startsOn)).replace(/^1 /, "1er ");
    messages.push(...(await db.query<Message>(
      `INSERT INTO notifications (user_id, kind, title, body, url, event_key)
       SELECT id, 'event', $1, 'C''est le bon moment pour comparer les prix et préparer votre liste.', '/calendrier', $2 FROM users WHERE remind_events
       ON CONFLICT (user_id, event_key) DO NOTHING RETURNING ${MESSAGE}`, [`${e.name}, le ${date}`, e.key])).rows);
  }
  return messages;
}

// --- Notifications sur l'appareil ---

/** Le serveur n'écrit qu'aux services de notification des navigateurs, jamais à une adresse choisie par un visiteur. */
export function isPushService(endpoint: string): boolean {
  const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
  return url?.protocol === "https:" && !url.port && !url.username
    && (["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com"].includes(url.hostname) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname));
}

export async function pushKeys(db: Db): Promise<{ publicKey: string; privateKey: string }> {
  const read = async () => (await db.query(`SELECT public_key AS "publicKey", private_key AS "privateKey" FROM push_keys`)).rows[0];
  const known = await read();
  if (known) return known;
  const keys = webpush.generateVAPIDKeys();
  await db.query("INSERT INTO push_keys (public_key, private_key) VALUES ($1, $2) ON CONFLICT DO NOTHING", [keys.publicKey, keys.privateKey]);
  return read();
}

export async function subscribe(db: Db, userId: string, s: { endpoint: string; p256dh: string; auth: string }) {
  await db.query(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1,$2,$3,$4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now()`,
    [s.endpoint, userId, s.p256dh, s.auth]);
  await db.query(
    `DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint NOT IN
       (SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_DEVICES})`, [userId]);
}

type Send = (s: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;
export async function pushMessages(db: Db, messages: Message[], send?: Send) {
  if (!messages.length) return;
  const keys = await pushKeys(db);
  const vapidDetails = { subject: process.env.RENDER_EXTERNAL_URL ?? "https://localhost", ...keys };
  const deliver: Send = send ?? ((s, payload) => webpush.sendNotification(s, payload, { vapidDetails, TTL: 86_400, timeout: 10_000 }));
  for (const m of messages) {
    const { rows } = await db.query("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1", [m.userId]);
    await Promise.all(rows.map(async (s) => {
      try {
        await deliver({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: m.title, body: m.body, url: m.url }));
      } catch (err) {
        // Appareil désinscrit : on l'oublie. Pour le reste, l'alerte reste lisible dans l'application.
        if ([404, 410].includes((err as { statusCode?: number }).statusCode ?? 0)) await db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [s.endpoint]);
      }
    }));
  }
}

export function startAlerts(db: Db, log: { error: (err: unknown, msg: string) => void }) {
  let running: Promise<void> | null = null;
  const pass = () => {
    running ??= (async () => pushMessages(db, [...await checkFollows(db), ...await remindEvents(db)]))()
      .catch((err) => log.error(err, "Alertes non envoyées")).finally(() => { running = null; });
  };
  pass();
  const timer = setInterval(pass, 10 * 60_000);
  timer.unref();
  return async () => { clearInterval(timer); await running; };
}
