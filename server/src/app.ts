import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyRequest } from "fastify";
import { z, ZodError } from "zod";
import * as auth from "./auth.js";
import { Cache } from "./cache.js";
import * as catalog from "./catalog.js";
import { collectStatus } from "./collect/run.js";
import type { Db } from "./db.js";
import { AppError } from "./errors.js";
import { upcomingEvents } from "./events.js";
import * as follows from "./follows.js";
import * as lists from "./lists.js";
import { Quota } from "./quota.js";
import { registerServices } from "./services/routes.js";
import { compareSellers } from "./sellers.js";
import { localDate } from "./prices/freshness.js";
import { reviewPrice, submitPrice } from "./prices/ingest.js";

const id = z.coerce.number().int().positive().max(2_147_483_647);
const text = (max: number, label: string) => z.string().trim().min(1, `${label} est obligatoire.`).max(max, `${label} est trop long.`);
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const day = z.iso.date("Date incorrecte.");
const amount = z.number("Indiquez un prix.").int().positive("Indiquez un prix.").max(1_000_000_000);

const DAY = 86_400_000;

const place = z.object({
  area: z.string().max(80).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});
const position = (p: z.infer<typeof place>) => (p.lat !== undefined && p.lng !== undefined ? { lat: p.lat, lng: p.lng } : null);
const params = (req: FastifyRequest, key = "id") => id.parse((req.params as Record<string, string>)[key]);
const uuid = (req: FastifyRequest, key = "id") => {
  const parsed = z.uuid().safeParse((req.params as Record<string, string>)[key]);
  if (!parsed.success) throw new AppError(404, "Élément introuvable.");
  return parsed.data;
};

/** Adresse écrite dans les journaux : sans la recherche ni la position, et sans le jeton d'une invitation. */
export const loggedUrl = (url: string) => url.replace(/\?.*$/s, "").replace(/^(\/rejoindre\/).+/, "$1…");

/** La route reconnue fait foi, pas l'adresse reçue : « /%61pi/… » mène aussi à l'API. */
const isApi = (req: FastifyRequest) => req.routeOptions.url?.startsWith("/api/") ?? false;

export async function buildApp(db: Db, options: { logger?: boolean; rateLimit?: boolean } = {}) {
  const proxies = Number(process.env.TRUSTED_PROXIES ?? 1);
  const app = Fastify({
    logger: options.logger ? {
      serializers: { req: (req: FastifyRequest) => ({ method: req.method, url: loggedUrl(req.url), remoteAddress: req.ip }) },
    } : false,
    // Nombre de relais de l'hébergeur à croire pour connaître l'adresse IP du visiteur.
    trustProxy: (_address, hop) => hop < proxies,
  });
  const cache = new Cache();
  const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        // Les images de produits et les tuiles de carte viennent d'autres sites, toujours en HTTPS.
        "img-src": ["'self'", "data:", "https:"],
        // Le lecteur de codes-barres est un module WebAssembly servi par l'application.
        "script-src": ["'self'", "'wasm-unsafe-eval'"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "font-src": ["'self'", "data:"],
        "upgrade-insecure-requests": process.env.NODE_ENV === "production" ? [] : null,
      },
    },
    // OpenStreetMap refuse les tuiles demandées sans origine.
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });
  // Pas de cookie entre origines : les applications mobiles utilisent un jeton.
  await app.register(cors, { origin: origins, methods: ["GET", "POST", "PATCH", "DELETE"] });
  await app.register(cookie);
  if (options.rateLimit ?? true) await app.register(rateLimit, {
    max: 300, timeWindow: "1 minute",
    // Les fichiers de l'interface ne comptent pas : plusieurs personnes partagent souvent la même adresse.
    allowList: (req) => !isApi(req),
  });
  const strict = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };
  // Une page de résultats affiche jusqu'à 100 photos : elles ont leur propre compteur, plus large.
  const images = { config: { rateLimit: { max: 1500, timeWindow: "1 minute" } } };
  const writes = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } };

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues[0]?.message ?? "Demande incorrecte." });
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.message });
    // Caractère que PostgreSQL ne sait pas ranger dans un texte.
    if (err.code === "22021") return reply.code(400).send({ error: "Demande incorrecte." });
    if (err.statusCode === 429) return reply.code(429).send({ error: "Trop d'essais. Patientez une minute." });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: "Demande incorrecte." });
    req.log.error(err);
    return reply.code(500).send({ error: "Un problème est survenu. Réessayez dans un instant." });
  });

  app.decorateRequest("user", null);
  app.addHook("onRequest", async (req, reply) => {
    // La position sert aux distances, la caméra à lire un code-barres. Jamais le micro.
    reply.header("permissions-policy", "camera=(self), microphone=(), geolocation=(self)");
    if (!isApi(req)) return;
    // Aucune réponse personnelle ne doit rester dans un cache intermédiaire. Les photos publiques remplacent cette valeur.
    reply.header("cache-control", "no-store");
    const token = auth.readToken(req);
    if (token) req.user = await auth.findSession(db, token);
  });

  app.get("/api/health", async () => {
    await db.query("SELECT 1");
    return { ok: true };
  });

  // Ce que la collecte lit est déjà public : son état l'est aussi, et le contrôle de la nuit s'en sert.
  app.get("/api/collect", async () => ({ sites: await collectStatus(db) }));

  // --- Comptes ---
  const newPassword = z.string().min(10, "Le mot de passe doit contenir au moins 10 caractères.").max(200)
    .refine((p) => !auth.isTooCommon(p), "Ce mot de passe est trop facile à deviner. Choisissez-en un autre.");
  const credentials = z.object({ email: z.email("Adresse e-mail incorrecte.").max(200), password: newPassword });
  app.post("/api/auth/register", strict, async (req, reply) => {
    const body = credentials.extend({ displayName: text(60, "Le prénom") }).parse(req.body);
    const row = (
      await db.query(
        "INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING *",
        [body.email, body.displayName, await auth.hashPassword(body.password)],
      )
    ).rows[0];
    if (!row) throw new AppError(409, "Un compte existe déjà avec cette adresse. Connectez-vous.");
    return { user: auth.toUser(row), token: await auth.openSession(db, row.id, req, reply) };
  });
  app.post("/api/auth/login", strict, async (req, reply) => {
    const body = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    const user = await auth.checkLogin(db, body.email.trim(), body.password);
    if (!user) throw new AppError(401, "Adresse e-mail ou mot de passe incorrect.");
    return { user, token: await auth.openSession(db, user.id, req, reply) };
  });
  app.post("/api/auth/logout", async (req, reply) => {
    const token = auth.readToken(req);
    if (token) await auth.closeSession(db, token);
    reply.clearCookie(auth.COOKIE, { path: "/" });
    return { ok: true };
  });
  app.get("/api/me", async (req) => ({ user: req.user }));
  app.post("/api/me/password", strict, async (req) => {
    const user = auth.requireUser(req);
    const body = z.object({ current: z.string().max(200), password: newPassword }).parse(req.body);
    if (!(await auth.checkLogin(db, user.email, body.current))) throw new AppError(403, "Mot de passe actuel incorrect.");
    await auth.changePassword(db, user.id, body.password, auth.readToken(req)!);
    return { ok: true };
  });
  app.post("/api/me/delete", strict, async (req, reply) => {
    const user = auth.requireUser(req);
    const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
    if (!(await auth.checkLogin(db, user.email, password))) throw new AppError(403, "Mot de passe incorrect.");
    // Les listes créées par la personne disparaissent ; ses relevés de prix restent, sans son nom.
    await db.query("DELETE FROM lists WHERE id IN (SELECT list_id FROM list_members WHERE user_id = $1 AND role = 'owner')", [user.id]);
    await db.query("DELETE FROM users WHERE id = $1", [user.id]);
    reply.clearCookie(auth.COOKIE, { path: "/" });
    return { ok: true };
  });

  // --- Catalogue ---
  app.get("/api/config", () => cache.wrap("config", async () => {
    const [region, areas, categories, brands, demo] = await Promise.all([
      db.query(`SELECT code, name, currency, currency_decimals AS "currencyDecimals", timezone,
                  travel_cost_per_km AS "travelCostPerKm" FROM regions ORDER BY id LIMIT 1`),
      db.query(`SELECT area AS name, count(*) FILTER (WHERE store) AS stores FROM
                  (SELECT area, true AS store FROM stores UNION ALL SELECT area, false FROM providers WHERE NOT hidden) a
                GROUP BY area ORDER BY count(*) DESC, area`),
      db.query("SELECT slug, name, (SELECT count(*) FROM products p WHERE p.category_id = c.id) AS products FROM categories c ORDER BY position"),
      db.query("SELECT DISTINCT brand FROM products WHERE brand <> '' ORDER BY brand LIMIT 500"),
      db.query("SELECT EXISTS (SELECT 1 FROM stores WHERE is_demo) OR EXISTS (SELECT 1 FROM providers WHERE is_demo) AS demo"),
    ]);
    return {
      region: region.rows[0], areas: areas.rows, categories: categories.rows,
      brands: brands.rows.map((b) => b.brand as string), demo: demo.rows[0].demo as boolean,
    };
  }));

  const searchQuery = place.extend({
    q: z.string().max(120).optional(), category: z.string().max(60).optional(), brand: z.string().max(80).optional(),
    storeId: id.optional(), chainId: id.optional(), maxPrice: id.optional(), maxDistanceKm: z.coerce.number().positive().optional(), promoOnly: flag.optional(), grouped: flag.optional(),
    sort: z.enum(["relevance", "price", "unit_price", "discount"]).optional(),
    limit: z.coerce.number().int().min(1).max(60).optional(), offset: z.coerce.number().int().min(0).max(1000).optional(),
  });
  app.get("/api/products", async (req) => {
    const query = searchQuery.parse(req.query);
    const search = () => catalog.searchProducts(db, query, position(query));
    // Une position est propre à chaque personne : ces recherches ne vont pas dans le cache.
    return position(query) ? search() : cache.wrap(`search:${JSON.stringify(query)}`, search);
  });
  app.get("/api/products/:id", async (req) => {
    const query = place.parse(req.query);
    const product = await catalog.getProduct(db, params(req), position(query), query.area);
    const [similar, variants] = await Promise.all([
      catalog.cheaperSimilar(db, product, position(query), query.area), catalog.productVariants(db, product, query.area)]);
    return { product, variants, similar: similar.filter((p) => !p.family || p.family !== product.family) };
  });
  app.get("/api/products/:id/history", async (req) => {
    const query = place.extend({ days: z.coerce.number().int().min(1).max(3660).default(365) }).parse(req.query);
    return { points: await catalog.priceHistory(db, params(req), query.days, query.area) };
  });
  const productQuota = new Quota(100, DAY, "Vous avez ajouté beaucoup de produits aujourd'hui. Reprenez demain.");
  app.post("/api/products", writes, async (req, reply) => {
    const user = auth.requireUser(req);
    const body = z.object({
      name: text(120, "Le nom"), brand: z.string().trim().max(80).default(""), category: z.string(),
      quantity: z.number("Indiquez le format.").positive("Indiquez le format.").max(1_000_000), unit: z.enum(["g", "ml", "piece"]),
      gtin: z.string().trim().regex(/^\d{8,14}$/, "Un code-barres contient de 8 à 14 chiffres.").nullish(),
    }).parse(req.body);
    if (user.role !== "admin") productQuota.take(user.id);
    const category = (await db.query("SELECT id FROM categories WHERE slug = $1", [body.category])).rows[0];
    if (!category) throw new AppError(400, "Choisissez une catégorie.");
    const created = (
      await db.query(
        `INSERT INTO products (name, brand, category_id, quantity, unit, gtin, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT DO NOTHING RETURNING id`,
        [body.name, body.brand, category.id, body.quantity, body.unit, body.gtin ?? null, user.id],
      )
    ).rows[0];
    if (!created) throw new AppError(409, "Ce produit existe déjà. Cherchez-le par son nom ou son code-barres.");
    cache.clear();
    return reply.code(201).send({ id: created.id });
  });

  app.get("/api/stores", async (req) => {
    const query = place.parse(req.query);
    const from = position(query);
    const { rows } = await db.query(
      `SELECT s.id, s.name, c.name AS chain, s.chain_id AS "chainId", s.area, s.address, s.lat, s.lng, s.is_demo AS "isDemo",
         (SELECT count(*) FROM current_prices p WHERE p.store_id = s.id) AS "priceCount"
       FROM stores s LEFT JOIN chains c ON c.id = s.chain_id
       WHERE ($1::text IS NULL OR s.area = $1)
         -- Une boutique en ligne dont aucun prix n'a pu être lu n'a rien à montrer.
         AND (s.address NOT LIKE 'Vente en ligne sur %' OR EXISTS (SELECT 1 FROM current_prices p WHERE p.store_id = s.id)) ORDER BY s.name`,
      [query.area ?? null],
    );
    return { stores: rows.map((s) => ({ ...s, distanceKm: from && s.lat !== null && s.lng !== null ? catalog.distanceKm(from, s) : null })) };
  });
  app.get("/api/sellers", async (req) => {
    const { area, category } = z.object({ area: z.string().max(80).optional(), category: z.string().max(60).optional() }).parse(req.query);
    return cache.wrap(`sellers:${JSON.stringify([area, category])}`, () => compareSellers(db, area, category));
  });
  app.post("/api/stores", async (req, reply) => {
    auth.requireAdmin(req);
    const body = z.object({
      name: text(80, "Le nom"), chain: z.string().trim().max(80).default(""), area: text(80, "L'île ou la ville"),
      address: z.string().trim().max(200).default(""),
      lat: z.number().min(-90).max(90).nullable(), lng: z.number().min(-180).max(180).nullable(),
    }).parse(req.body);
    const chainId = body.chain
      ? (await db.query("INSERT INTO chains (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = excluded.name RETURNING id", [body.chain])).rows[0].id
      : null;
    const created = (
      await db.query(
        `INSERT INTO stores (region_id, chain_id, name, area, address, lat, lng)
         VALUES ((SELECT id FROM regions ORDER BY id LIMIT 1), $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`,
        [chainId, body.name, body.area, body.address, body.lat, body.lng],
      )
    ).rows[0];
    if (!created) throw new AppError(409, "Ce magasin existe déjà.");
    cache.clear();
    return reply.code(201).send({ id: created.id });
  });

  // --- Prix ---
  const priceQuota = new Quota(500, DAY, "Vous avez signalé beaucoup de prix aujourd'hui. Reprenez demain.");
  app.post("/api/prices", writes, async (req, reply) => {
    const user = auth.requireUser(req);
    const body = z.object({
      productId: id, storeId: id, amount, isPromo: z.boolean().default(false),
      regularAmount: amount.nullish(), promoEndsOn: day.nullish(), observedOn: day.nullish(),
    }).parse(req.body);
    if (user.role !== "admin") priceQuota.take(user.id);
    // Une date passée est rangée à midi UTC ; aujourd'hui (ou sans date) prend l'heure exacte.
    const backdated = body.observedOn ? new Date(`${body.observedOn}T12:00:00Z`) : null;
    const now = new Date();
    if (backdated && now.getTime() - backdated.getTime() > 366 * 86_400_000) throw new AppError(400, "Ce relevé date de plus d'un an.");
    const result = await submitPrice(db, {
      ...body, source: user.role === "admin" ? "staff" : "user", contributedBy: user.id,
      observedAt: backdated && now.getTime() - backdated.getTime() > 36 * 3_600_000 ? backdated : now,
    });
    cache.clear();
    return reply.code(201).send(result);
  });
  app.get("/api/admin/reviews", async (req) => {
    auth.requireAdmin(req);
    const { rows } = await db.query(
      `SELECT o.id, o.amount, o.is_promo AS "isPromo", o.regular_amount AS "regularAmount", o.observed_at AS "observedAt",
         o.review_reason AS reason, p.id AS "productId", p.name AS "productName", p.brand, s.name AS "storeName", src.name AS source,
         cp.amount AS "currentAmount"
       FROM price_observations o JOIN products p ON p.id = o.product_id JOIN stores s ON s.id = o.store_id
       JOIN sources src ON src.id = o.source_id
       LEFT JOIN current_prices cp ON cp.product_id = o.product_id AND cp.store_id = o.store_id
       WHERE o.status = 'quarantined' ORDER BY o.collected_at LIMIT 100`,
    );
    return { reviews: rows };
  });
  app.post("/api/admin/reviews/:id", async (req) => {
    const admin = auth.requireAdmin(req);
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
    await reviewPrice(db, params(req), accept, admin.id);
    cache.clear();
    return { ok: true };
  });

  registerServices(app, db, cache, { strict, writes, images });

  // --- Suivi et alertes ---
  app.get("/api/follows", async (req) => ({ follows: await follows.myFollows(db, auth.requireUser(req).id) }));
  app.post("/api/follows", writes, async (req, reply) => {
    const user = auth.requireUser(req);
    const body = z.object({ productId: id, area: text(80, "L'île"), target: amount.nullable().default(null) }).parse(req.body);
    await follows.follow(db, user.id, body.productId, body.area, body.target);
    return reply.code(201).send({ ok: true });
  });
  app.delete("/api/follows/:id", async (req) => {
    await follows.unfollow(db, auth.requireUser(req).id, params(req));
    return { ok: true };
  });
  app.get("/api/notifications", async (req) => {
    const user = auth.requireUser(req);
    const [messages, unread, settings] = await Promise.all([
      db.query(`SELECT id, kind, title, body, url, created_at AS "createdAt", read_at IS NOT NULL AS read FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 50`, [user.id]),
      db.query("SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL", [user.id]),
      db.query("SELECT remind_events FROM users WHERE id = $1", [user.id]),
    ]);
    return { notifications: messages.rows, unread: unread.rows[0].count, remindEvents: settings.rows[0].remind_events };
  });
  app.post("/api/notifications/read", writes, async (req) => {
    const user = auth.requireUser(req);
    // On ne marque que ce que la personne a sous les yeux, pas une alerte arrivée entre-temps.
    const { upTo } = z.object({ upTo: z.number().int().positive() }).parse(req.body);
    await db.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id <= $2 AND read_at IS NULL", [user.id, upTo]);
    return { ok: true };
  });
  app.get("/api/push/key", async (req) => {
    auth.requireUser(req);
    return { key: (await follows.pushKeys(db)).publicKey };
  });
  app.post("/api/push/subscribe", writes, async (req, reply) => {
    const user = auth.requireUser(req);
    const body = z.object({
      endpoint: z.string().max(1000).refine(follows.isPushService, "Ce navigateur n'est pas pris en charge."),
      keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}=*$/), auth: z.string().regex(/^[\w-]{16,40}=*$/) }),
    }).parse(req.body);
    await follows.subscribe(db, user.id, { endpoint: body.endpoint, ...body.keys });
    return reply.code(201).send({ ok: true });
  });
  // Sans compte : après une déconnexion, l'appareil doit encore pouvoir se désinscrire. L'adresse est secrète.
  app.post("/api/push/unsubscribe", writes, async (req) => {
    await db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [z.object({ endpoint: z.string().max(1000) }).parse(req.body).endpoint]);
    return { ok: true };
  });

  // --- Calendrier ---
  app.get("/api/events", async () => {
    const { timezone } = (await db.query("SELECT timezone FROM regions ORDER BY id LIMIT 1")).rows[0];
    return { events: await upcomingEvents(db, localDate(new Date(), timezone)) };
  });
  app.post("/api/events/reminders", writes, async (req) => {
    const user = auth.requireUser(req);
    await db.query("UPDATE users SET remind_events = $2 WHERE id = $1", [user.id, z.object({ enabled: z.boolean() }).parse(req.body).enabled]);
    return { ok: true };
  });
  app.post("/api/admin/events", async (req, reply) => {
    auth.requireAdmin(req);
    const body = z.object({ name: text(80, "Le nom"), startsOn: day, endsOn: day.nullable().default(null) })
      .refine((b) => !b.endsOn || b.endsOn >= b.startsOn, "La fin doit suivre le début.").parse(req.body);
    const { rowCount } = await db.query("INSERT INTO events (name, starts_on, ends_on) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [body.name, body.startsOn, body.endsOn]);
    if (!rowCount) throw new AppError(409, "Cet événement existe déjà.");
    return reply.code(201).send({ ok: true });
  });
  app.delete("/api/admin/events/:id", async (req) => {
    auth.requireAdmin(req);
    await db.query("DELETE FROM events WHERE id = $1", [params(req)]);
    return { ok: true };
  });

  // --- Listes ---
  app.get("/api/lists", async (req) => ({ lists: await lists.myLists(db, auth.requireUser(req).id) }));
  app.post("/api/lists", writes, async (req, reply) => {
    const user = auth.requireUser(req);
    const { name } = z.object({ name: text(80, "Le nom") }).parse(req.body);
    return reply.code(201).send(await lists.createList(db, user.id, user.plan, name));
  });
  app.post("/api/lists/join", strict, async (req) => {
    const user = auth.requireUser(req);
    return lists.joinList(db, z.object({ token: z.string().min(10).max(60) }).parse(req.body).token, user.id);
  });
  app.get("/api/lists/:id", async (req) => ({ list: await lists.getList(db, uuid(req), auth.requireUser(req).id) }));
  app.patch("/api/lists/:id", async (req) => {
    const listId = uuid(req);
    await lists.access(db, listId, auth.requireUser(req).id, true);
    const { name } = z.object({ name: text(80, "Le nom") }).parse(req.body);
    await db.query("UPDATE lists SET name = $2, updated_at = now() WHERE id = $1", [listId, name]);
    return { ok: true };
  });
  app.delete("/api/lists/:id", async (req) => {
    const listId = uuid(req);
    await lists.access(db, listId, auth.requireUser(req).id, true);
    await db.query("DELETE FROM lists WHERE id = $1", [listId]);
    return { ok: true };
  });
  app.post("/api/lists/:id/items", async (req, reply) => {
    const user = auth.requireUser(req);
    const body = z.object({ productId: id.optional(), label: z.string().trim().min(1).max(120).optional(), quantity: z.number().int().min(1).max(999).default(1) })
      .refine((b) => (b.productId === undefined) !== (b.label === undefined), "Indiquez un article.").parse(req.body);
    await lists.addItem(db, uuid(req), user.id, body);
    return reply.code(201).send({ ok: true });
  });
  app.patch("/api/lists/:id/items/:itemId", async (req) => {
    const user = auth.requireUser(req);
    const patch = z.object({ quantity: z.number().int().min(1).max(999).optional(), checked: z.boolean().optional(), productId: id.optional() }).parse(req.body);
    await lists.updateItem(db, uuid(req), user.id, uuid(req, "itemId"), patch);
    return { ok: true };
  });
  app.delete("/api/lists/:id/items/:itemId", async (req) => {
    await lists.removeItem(db, uuid(req), auth.requireUser(req).id, uuid(req, "itemId"));
    return { ok: true };
  });
  app.post("/api/lists/:id/share", async (req) => {
    const user = auth.requireUser(req);
    return lists.setSharing(db, uuid(req), user.id, z.object({ enabled: z.boolean() }).parse(req.body).enabled);
  });
  app.delete("/api/lists/:id/members/:userId", async (req) => {
    await lists.removeMember(db, uuid(req), auth.requireUser(req).id, uuid(req, "userId"));
    return { ok: true };
  });
  app.get("/api/lists/:id/basket", async (req) => {
    const user = auth.requireUser(req);
    const query = place.extend({
      area: z.string().max(80), costPerKm: z.coerce.number().int().min(0).max(100_000).default(0),
      maxStores: z.coerce.number().int().min(1).max(3).default(3),
    }).parse(req.query);
    return lists.estimateBasket(db, uuid(req), user.id, { ...query, position: position(query) });
  });

  // --- Interface web compilée ---
  const webDir = fileURLToPath(new URL("../../web/dist/", import.meta.url));
  const hasWeb = existsSync(webDir);
  if (hasWeb) await app.register(fastifyStatic, { root: webDir, setHeaders: (res, path) => {
    // Vite met une empreinte dans le nom de ces fichiers : ils ne changent jamais.
    if (path.includes("/assets/")) res.header("cache-control", "public, max-age=31536000, immutable");
    // Les photos changent rarement, mais gardent leur nom.
    else if (path.endsWith(".webp")) res.header("cache-control", "public, max-age=604800, stale-while-revalidate=2592000");
  } });
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && req.method === "GET" && !req.url.startsWith("/api/")) return reply.sendFile("index.html");
    return reply.code(404).send({ error: "Page introuvable." });
  });
  return app;
}
