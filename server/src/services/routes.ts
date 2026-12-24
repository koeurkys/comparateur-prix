import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import * as auth from "../auth.js";
import type { Cache } from "../cache.js";
import { type Db, transaction } from "../db.js";
import { AppError, notFound } from "../errors.js";
import { isCurrent, rankProviders, type Attributes, type Offer } from "./pricing.js";

interface Criterion { id: number; name: string; kind: "choice" | "yes_no"; options: string[] }
interface Trade { id: number; slug: string; name: string; icon: string | null; familyId: number | null; familyName: string | null; approved: boolean }

const MAX_OFFERS = 60, MAX_PHOTOS = 10, MAX_PHOTO_BYTES = 500_000;

const id = z.coerce.number().int().positive().max(2_147_483_647);
const text = (max: number, label: string) => z.string().trim().min(1, `${label} est obligatoire.`).max(max, `${label} est trop long.`);
const optional = (max: number) => z.string().trim().max(max).default("");
const basis = z.enum(["fixed", "hour", "day", "km", "m2", "quote"]);
const param = (req: FastifyRequest) => id.parse((req.params as { id: string }).id);

const SELECT_TRADE = `SELECT t.id, t.slug, t.name, coalesce(t.icon, f.icon) AS icon, t.parent_id AS "familyId", f.name AS "familyName", t.approved
  FROM trades t LEFT JOIN trades f ON f.id = t.parent_id`;
const SELECT_OFFER = `SELECT id, provider_id AS "providerId", trade_id AS "tradeId", name, description, basis, amount, is_minimum AS "isMinimum",
  duration_minutes AS "durationMinutes", attributes, confirmed_at AS "confirmedAt", (SELECT s.name FROM sources s WHERE s.id = source_id) AS source FROM offers`;

export function registerServices(app: FastifyInstance, db: Db, cache: Cache, limits: Record<"strict" | "writes" | "images", RouteShorthandOptions>) {
  const slugify = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const criteriaOf = async (trade: Trade): Promise<Criterion[]> => (await db.query(
    "SELECT id, name, kind, options FROM trade_criteria WHERE trade_id = $1 OR trade_id = $2 ORDER BY trade_id = $1 DESC, position, id", [trade.id, trade.familyId])).rows;

  /** La fiche, si la personne a le droit de la modifier. */
  async function editable(req: FastifyRequest, providerId: number) {
    const user = auth.requireUser(req);
    const row = (await db.query("SELECT id, owner_id FROM providers WHERE id = $1", [providerId])).rows[0];
    if (!row || (row.owner_id !== user.id && user.role !== "admin")) throw notFound("Fiche");
    return row.id as number;
  }

  // --- Métiers ---
  app.get("/api/trades", (req) => {
    const { area } = z.object({ area: z.string().max(80).optional() }).parse(req.query);
    return cache.wrap(`trades:${area ?? ""}`, async () => {
      const { rows } = await db.query(
        `${SELECT_TRADE.replace("t.approved", `t.approved,
           (SELECT count(DISTINCT o.provider_id) FROM offers o JOIN providers p ON p.id = o.provider_id WHERE o.trade_id = t.id AND NOT p.hidden AND ($1::text IS NULL OR p.area = $1)) AS priced,
           (SELECT count(*) FROM providers p WHERE NOT p.hidden AND ($1::text IS NULL OR p.area = $1) AND p.id IN
             (SELECT provider_id FROM offers WHERE trade_id = t.id UNION SELECT provider_id FROM provider_trades WHERE trade_id = t.id)) AS providers`)}
         WHERE t.approved ORDER BY t.position, t.name`, [area ?? null]);
      return { families: rows.filter((r) => !r.familyId).map((f) => ({ ...f, trades: rows.filter((t) => t.familyId === f.id) })) };
    });
  });

  const tradeQuery = z.object({
    area: z.string().max(80).optional(), q: z.string().max(120).optional(), basis: basis.optional(), maxPrice: id.optional(),
    sort: z.enum(["price", "recent"]).default("price"),
    criteria: z.string().max(1000).optional().transform((v, ctx) => {
      if (!v) return {};
      try { return z.record(z.string().regex(/^\d+$/), z.string().max(80)).parse(JSON.parse(v)); }
      catch { ctx.addIssue({ code: "custom", message: "Filtre incorrect." }); return z.NEVER; }
    }),
  });
  app.get("/api/trades/:id", async (req) => {
    const { area, sort, ...filters } = tradeQuery.parse(req.query);
    const trade = (await db.query<Trade>(`${SELECT_TRADE} WHERE t.slug = $1 AND t.parent_id IS NOT NULL AND t.approved`, [(req.params as { id: string }).id])).rows[0];
    if (!trade) throw notFound("Métier");
    const [criteria, offers] = await Promise.all([criteriaOf(trade), db.query<Offer & { providerId: number }>(
      `${SELECT_OFFER} WHERE trade_id = $1 AND provider_id IN (SELECT id FROM providers WHERE NOT hidden AND ($2::text IS NULL OR area = $2))`, [trade.id, area ?? null])]);
    const candidates = [...Map.groupBy(offers.rows, (o) => o.providerId)].map(([providerId, list]) => ({ id: providerId, offers: list as Offer[] }));
    const ranked = rankProviders(candidates, filters, sort);
    const info = new Map((await db.query(
      `SELECT id, name, area, address, (SELECT ph.id FROM photos ph WHERE ph.provider_id = p.id ORDER BY ph.created_at LIMIT 1) AS "photoId"
       FROM providers p WHERE id = ANY($1)`, [ranked.map((r) => r.id)])).rows.map((r) => [r.id, r]));
    return {
      trade, criteria,
      bases: [...new Set(offers.rows.map((o) => o.basis))],
      total: candidates.length,
      providers: ranked.slice(0, 100).map(({ offers: kept, ...r }) => ({ ...info.get(r.id), ...r, matching: kept.length, offers: kept })),
    };
  });

  /** Les entreprises connues par une source ouverte, dont on n'a pas encore les tarifs. */
  app.get("/api/trades/:id/directory", async (req) => {
    const f = z.object({ area: z.string().max(80).optional(), q: z.string().trim().max(80).default(""), offset: z.coerce.number().int().min(0).max(20_000).default(0) }).parse(req.query);
    const { rows } = await db.query(
      `SELECT p.id, p.name, p.address, count(*) OVER () AS total
       FROM provider_trades l JOIN providers p ON p.id = l.provider_id JOIN trades t ON t.id = l.trade_id
       WHERE t.slug = $1 AND NOT p.hidden AND ($2::text IS NULL OR p.area = $2) AND normalize_text(p.name || ' ' || p.address) LIKE '%' || normalize_text($3) || '%'
         AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.provider_id = p.id AND o.trade_id = t.id)
       ORDER BY p.name, p.id LIMIT 30 OFFSET $4`, [(req.params as { id: string }).id, f.area ?? null, f.q.replace(/[\\%_]/g, "\\$&"), f.offset]);
    return { total: (rows[0]?.total as number | undefined) ?? 0, providers: rows.map(({ total: _, ...p }) => p) };
  });

  app.get("/api/trades/:id/criteria", async (req) => {
    const trade = (await db.query<Trade>(`${SELECT_TRADE} WHERE t.id = $1`, [param(req)])).rows[0];
    if (!trade) throw notFound("Métier");
    return { criteria: await criteriaOf(trade) };
  });

  /** Un professionnel dont le métier manque peut le proposer et s'en servir tout de suite sur sa fiche. */
  app.post("/api/trades", limits.strict, async (req, reply) => {
    const user = auth.requireUser(req);
    const body = z.object({ name: text(60, "Le métier"), familyId: id }).parse(req.body);
    const family = (await db.query("SELECT id FROM trades WHERE id = $1 AND parent_id IS NULL", [body.familyId])).rows[0];
    if (!family) throw new AppError(400, "Choisissez une famille de métiers.");
    const existing = (await db.query("SELECT id, parent_id FROM trades WHERE normalize_text(name) = normalize_text($1)", [body.name])).rows[0];
    if (existing?.parent_id) return { id: existing.id };
    if (existing) throw new AppError(409, "Ce nom est déjà celui d'une famille de métiers.");
    const slug = slugify(body.name);
    if (!slug) throw new AppError(400, "Écrivez le nom du métier en lettres.");
    const taken = (await db.query("SELECT 1 FROM trades WHERE slug = $1", [slug])).rowCount;
    const created = (await db.query("INSERT INTO trades (parent_id, slug, name, approved) VALUES ($1, $2, $3, $4) RETURNING id",
      [family.id, taken ? `${slug}-${Date.now().toString(36)}` : slug, body.name, user.role === "admin"])).rows[0];
    cache.clear();
    return reply.code(201).send({ id: created.id });
  });

  // --- Fiches ---
  app.get("/api/providers/:id", async (req) => {
    const row = (await db.query(
      `SELECT id, owner_id, name, description, area, address, phone, hidden, is_demo AS "isDemo", 
         (SELECT json_build_object('name', s.name, 'license', s.license, 'url', s.terms_url, 'date', s.imported_at) FROM sources s WHERE s.id = source_id) AS source FROM providers WHERE id = $1`, [param(req)])).rows[0];
    const canEdit = !!row && !!req.user && (row.owner_id === req.user.id || req.user.role === "admin");
    if (!row || (row.hidden && !canEdit)) throw notFound("Fiche");
    const { owner_id: _, ...provider } = row;
    const now = new Date();
    const [offers, photos] = await Promise.all([
      db.query<Offer>(`${SELECT_OFFER} WHERE provider_id = $1 ORDER BY amount NULLS LAST, id`, [row.id]),
      db.query("SELECT id FROM photos WHERE provider_id = $1 ORDER BY created_at", [row.id]),
    ]);
    const trades = (await db.query<Trade>(`${SELECT_TRADE} WHERE t.id = ANY($1) OR t.id IN (SELECT trade_id FROM provider_trades WHERE provider_id = $2) ORDER BY t.name`,
      [offers.rows.map((o) => o.tradeId), row.id])).rows;
    return {
      provider: {
        ...provider, canEdit, photos: photos.rows.map((p) => p.id as string),
        trades: await Promise.all(trades.map(async (t) => ({ ...t, criteria: await criteriaOf(t) }))),
        offers: offers.rows.map((o) => ({ ...o, current: isCurrent(o, now) })),
      },
    };
  });
  app.get("/api/me/provider", async (req) => {
    const user = auth.requireUser(req);
    return { id: ((await db.query("SELECT id FROM providers WHERE owner_id = $1", [user.id])).rows[0]?.id as number | undefined) ?? null };
  });
  const profile = z.object({
    name: text(80, "Le nom"), description: optional(1000), area: text(80, "L'île"), address: optional(200),
    phone: z.string().trim().regex(/^[+\d][\d .()-]{5,24}$/, "Numéro de téléphone incorrect.").or(z.literal("")).default(""),
  });
  app.post("/api/providers", limits.writes, async (req, reply) => {
    const user = auth.requireUser(req);
    const b = profile.parse(req.body);
    const created = (await db.query(
      "INSERT INTO providers (owner_id, name, description, area, address, phone) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
      [user.id, b.name, b.description, b.area, b.address, b.phone])).rows[0];
    if (!created) throw new AppError(409, "Vous avez déjà une fiche.");
    cache.clear();
    return reply.code(201).send({ id: created.id });
  });
  app.patch("/api/providers/:id", limits.writes, async (req) => {
    const b = profile.parse(req.body);
    await db.query("UPDATE providers SET name = $2, description = $3, area = $4, address = $5, phone = $6 WHERE id = $1",
      [await editable(req, param(req)), b.name, b.description, b.area, b.address, b.phone]);
    cache.clear();
    return { ok: true };
  });
  app.delete("/api/providers/:id", async (req) => {
    const providerId = await editable(req, param(req));
    // Sinon il suffirait de supprimer une fiche masquée puis de la recréer pour qu'elle redevienne visible.
    const { rowCount } = await db.query("DELETE FROM providers WHERE id = $1 AND (NOT hidden OR $2)", [providerId, req.user?.role === "admin"]);
    if (!rowCount) throw new AppError(403, "Cette fiche a été masquée par l'équipe. Elle ne peut pas être supprimée.");
    cache.clear();
    return { ok: true };
  });
  app.post("/api/providers/:id/confirm", limits.writes, async (req) => {
    await db.query("UPDATE offers SET confirmed_at = now() WHERE provider_id = $1", [await editable(req, param(req))]);
    return { ok: true };
  });

  // --- Formules ---
  const offerBody = z.object({
    tradeId: id, name: text(80, "Le nom de la formule"), description: optional(500), basis,
    amount: z.number("Indiquez un prix.").int().positive("Indiquez un prix.").max(1_000_000_000).nullable(),
    isMinimum: z.boolean().default(false), durationMinutes: z.number().int().positive().max(100_000).nullable().default(null),
    attributes: z.record(z.string().regex(/^\d+$/), z.union([z.literal(true), z.array(z.string().max(80)).max(30)])).default({}),
  }).refine((b) => b.basis === "quote" || b.amount !== null, "Indiquez un prix.");

  async function validOffer(req: FastifyRequest) {
    const b = offerBody.parse(req.body);
    const trade = (await db.query<Trade>(`${SELECT_TRADE} WHERE t.id = $1 AND t.parent_id IS NOT NULL`, [b.tradeId])).rows[0];
    if (!trade) throw new AppError(400, "Choisissez un métier.");
    const attributes: Attributes = {};
    for (const c of await criteriaOf(trade)) {
      const value = b.attributes[c.id];
      if (c.kind === "yes_no" ? value === true : Array.isArray(value) && value.length > 0) {
        if (Array.isArray(value) && value.some((v) => !c.options.includes(v))) throw new AppError(400, `Choix incorrect pour « ${c.name} ».`);
        attributes[c.id] = value!;
      }
    }
    return { ...b, amount: b.basis === "quote" ? null : b.amount, isMinimum: b.basis !== "quote" && b.isMinimum, attributes };
  }
  app.post("/api/providers/:id/offers", limits.writes, async (req, reply) => {
    const providerId = await editable(req, param(req));
    const b = await validOffer(req);
    if ((await db.query("SELECT count(*) AS n FROM offers WHERE provider_id = $1", [providerId])).rows[0].n >= MAX_OFFERS)
      throw new AppError(409, `Une fiche peut contenir ${MAX_OFFERS} formules au plus.`);
    const offerId = await transaction(db, async (tx) => {
      const created = (await tx.query(
        `INSERT INTO offers (provider_id, trade_id, name, description, basis, amount, is_minimum, duration_minutes, attributes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [providerId, b.tradeId, b.name, b.description, b.basis, b.amount, b.isMinimum, b.durationMinutes, b.attributes])).rows[0].id;
      await tx.query("INSERT INTO offer_prices (offer_id, basis, amount) VALUES ($1, $2, $3)", [created, b.basis, b.amount]);
      return created as number;
    });
    cache.clear();
    return reply.code(201).send({ id: offerId });
  });
  const providerOfOffer = async (offerId: number) => {
    const row = (await db.query("SELECT provider_id, basis, amount FROM offers WHERE id = $1", [offerId])).rows[0];
    if (!row) throw notFound("Formule");
    return row as { provider_id: number; basis: string; amount: number | null };
  };
  app.patch("/api/offers/:id", limits.writes, async (req) => {
    const offerId = param(req);
    const before = await providerOfOffer(offerId);
    await editable(req, before.provider_id);
    const b = await validOffer(req);
    await transaction(db, async (tx) => {
      await tx.query(
        `UPDATE offers SET trade_id = $2, name = $3, description = $4, basis = $5, amount = $6, is_minimum = $7, duration_minutes = $8,
           attributes = $9, confirmed_at = now(), source_id = NULL WHERE id = $1`,
        [offerId, b.tradeId, b.name, b.description, b.basis, b.amount, b.isMinimum, b.durationMinutes, b.attributes]);
      if (before.amount !== b.amount || before.basis !== b.basis)
        await tx.query("INSERT INTO offer_prices (offer_id, basis, amount) VALUES ($1, $2, $3)", [offerId, b.basis, b.amount]);
    });
    cache.clear();
    return { ok: true };
  });
  app.delete("/api/offers/:id", async (req) => {
    const offerId = param(req);
    await editable(req, (await providerOfOffer(offerId)).provider_id);
    await db.query("DELETE FROM offers WHERE id = $1", [offerId]);
    cache.clear();
    return { ok: true };
  });

  // --- Photos : réduites par le navigateur, puis rangées dans la base (le disque de l'hébergeur gratuit est effacé à chaque démarrage) ---
  app.addContentTypeParser("image/jpeg", { parseAs: "buffer", bodyLimit: MAX_PHOTO_BYTES }, (_req, body, done) => done(null, body));
  app.post("/api/providers/:id/photos", { ...limits.writes, bodyLimit: MAX_PHOTO_BYTES }, async (req, reply) => {
    const providerId = await editable(req, param(req));
    const content = req.body;
    // Les premiers octets font foi, pas le type annoncé.
    if (!Buffer.isBuffer(content) || content.length < 100 || content.readUIntBE(0, 3) !== 0xffd8ff) throw new AppError(400, "Envoyez une photo au format JPEG.");
    const created = (await db.query(
      `INSERT INTO photos (provider_id, type, content) SELECT $1, 'image/jpeg', $2
       WHERE (SELECT count(*) FROM photos WHERE provider_id = $1) < $3 RETURNING id`, [providerId, content, MAX_PHOTOS])).rows[0];
    if (!created) throw new AppError(409, `Une fiche peut contenir ${MAX_PHOTOS} photos au plus.`);
    return reply.code(201).send({ id: created.id });
  });
  const photoId = (req: FastifyRequest) => {
    const parsed = z.uuid().safeParse((req.params as { id: string }).id);
    if (!parsed.success) throw notFound("Photo");
    return parsed.data;
  };
  app.get("/api/photos/:id", limits.images, async (req, reply) => {
    const row = (await db.query(
      `SELECT ph.type, ph.content, p.hidden, p.owner_id FROM photos ph JOIN providers p ON p.id = ph.provider_id WHERE ph.id = $1`, [photoId(req)])).rows[0];
    if (!row || (row.hidden && row.owner_id !== req.user?.id && req.user?.role !== "admin")) throw notFound("Photo");
    return reply.type(row.type).header("cache-control", row.hidden ? "private, no-store" : "public, max-age=86400").send(row.content);
  });
  app.delete("/api/photos/:id", async (req) => {
    const row = (await db.query("SELECT id, provider_id FROM photos WHERE id = $1", [photoId(req)])).rows[0];
    if (!row) throw notFound("Photo");
    await editable(req, row.provider_id);
    await db.query("DELETE FROM photos WHERE id = $1", [row.id]);
    return { ok: true };
  });

  // --- Équipe ---
  app.get("/api/admin/trades", async (req) => {
    auth.requireAdmin(req);
    const [trades, criteria] = await Promise.all([
      db.query(`${SELECT_TRADE} ORDER BY t.approved, f.position NULLS FIRST, t.position, t.name`),
      db.query(`SELECT id, trade_id AS "tradeId", name, kind, options FROM trade_criteria ORDER BY position, id`)]);
    return { trades: trades.rows, criteria: criteria.rows };
  });
  app.post("/api/admin/families", async (req, reply) => {
    auth.requireAdmin(req);
    const { name } = z.object({ name: text(60, "Le nom") }).parse(req.body);
    const created = (await db.query("INSERT INTO trades (slug, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id", [slugify(name), name])).rows[0];
    if (!created) throw new AppError(409, "Ce nom existe déjà.");
    cache.clear();
    return reply.code(201).send({ id: created.id });
  });
  app.post("/api/admin/trades/:id/approve", async (req) => {
    auth.requireAdmin(req);
    await db.query("UPDATE trades SET approved = true WHERE id = $1", [param(req)]);
    cache.clear();
    return { ok: true };
  });
  app.delete("/api/admin/trades/:id", async (req) => {
    auth.requireAdmin(req);
    const tradeId = param(req);
    const used = (await db.query("SELECT EXISTS (SELECT 1 FROM offers WHERE trade_id = $1) OR EXISTS (SELECT 1 FROM trades WHERE parent_id = $1) AS used", [tradeId])).rows[0].used;
    if (used) throw new AppError(409, "Ce métier est utilisé : il ne peut pas être supprimé.");
    await db.query("DELETE FROM trades WHERE id = $1", [tradeId]);
    cache.clear();
    return { ok: true };
  });
  app.post("/api/admin/trades/:id/criteria", async (req, reply) => {
    auth.requireAdmin(req);
    const b = z.object({ name: text(60, "Le nom"), kind: z.enum(["choice", "yes_no"]), options: z.array(z.string().trim().min(1).max(60)).max(30).default([]) })
      .refine((v) => v.kind === "yes_no" || new Set(v.options).size >= 2, "Indiquez au moins deux choix.").parse(req.body);
    const created = (await db.query(
      `INSERT INTO trade_criteria (trade_id, name, kind, options) SELECT id, $2, $3, $4 FROM trades WHERE id = $1 ON CONFLICT DO NOTHING RETURNING id`,
      [param(req), b.name, b.kind, b.kind === "choice" ? [...new Set(b.options)] : []])).rows[0];
    if (!created) throw new AppError(409, "Ce critère existe déjà.");
    return reply.code(201).send({ id: created.id });
  });
  app.delete("/api/admin/criteria/:id", async (req) => {
    auth.requireAdmin(req);
    await db.query("DELETE FROM trade_criteria WHERE id = $1", [param(req)]);
    return { ok: true };
  });
  app.post("/api/admin/providers/:id/visibility", async (req) => {
    auth.requireAdmin(req);
    await db.query("UPDATE providers SET hidden = $2 WHERE id = $1", [param(req), z.object({ hidden: z.boolean() }).parse(req.body).hidden]);
    cache.clear();
    return { ok: true };
  });
}
