import { randomBytes } from "node:crypto";
import { type BasketLine, type BasketStore, optimizeBasket } from "./basket.js";
import { distanceKm, loadPrices, type Position, type ProductSummary, searchProducts } from "./catalog.js";
import { type Db, type Queryable, transaction } from "./db.js";
import { cheaperSwaps, type Item } from "./equivalents.js";
import { AppError, notFound } from "./errors.js";

/** Limite de l'offre gratuite, prête pour une offre premium. */
const MAX_LISTS = { free: 20, premium: 500 };
const MAX_ITEMS = 200;

export async function myLists(db: Db, userId: string) {
  const { rows } = await db.query(
    `SELECT l.id, l.name, m.role, l.updated_at AS "updatedAt",
       (SELECT count(*) FROM list_items i WHERE i.list_id = l.id) AS "itemCount",
       (SELECT count(*) FROM list_items i WHERE i.list_id = l.id AND i.checked) AS "checkedCount",
       (SELECT count(*) FROM list_members x WHERE x.list_id = l.id) AS "memberCount"
     FROM lists l JOIN list_members m ON m.list_id = l.id AND m.user_id = $1
     ORDER BY l.updated_at DESC`,
    [userId],
  );
  return rows;
}

export async function createList(db: Db, userId: string, plan: "free" | "premium", name: string) {
  return transaction(db, async (tx) => {
    await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const { count } = (await tx.query("SELECT count(*) FROM list_members WHERE user_id = $1 AND role = 'owner'", [userId])).rows[0];
    if (count >= MAX_LISTS[plan]) throw new AppError(409, `Vous avez atteint la limite de ${MAX_LISTS[plan]} listes.`);
    const { id } = (await tx.query("INSERT INTO lists (name) VALUES ($1) RETURNING id", [name])).rows[0];
    await tx.query("INSERT INTO list_members VALUES ($1, $2, 'owner')", [id, userId]);
    return { id: id as string };
  });
}

/** Vérifie l'accès. Une liste inconnue et une liste d'autrui donnent la même réponse. */
export async function access(db: Queryable, listId: string, userId: string, owner = false) {
  const row = (await db.query("SELECT role FROM list_members WHERE list_id = $1 AND user_id = $2", [listId, userId])).rows[0];
  if (!row) throw notFound("Liste");
  if (owner && row.role !== "owner") throw new AppError(403, "Seule la personne qui a créé la liste peut faire cela.");
  return row.role as "owner" | "editor";
}

const touch = (db: Queryable, listId: string) => db.query("UPDATE lists SET updated_at = now() WHERE id = $1", [listId]);

export async function getList(db: Db, listId: string, userId: string) {
  const role = await access(db, listId, userId);
  const [list, members, items] = await Promise.all([
    db.query("SELECT id, name, invite_token, updated_at FROM lists WHERE id = $1", [listId]),
    db.query(
      `SELECT u.id, u.display_name AS "displayName", m.role FROM list_members m JOIN users u ON u.id = m.user_id
       WHERE m.list_id = $1 ORDER BY m.role DESC, u.display_name`, [listId]),
    db.query(
      `SELECT i.id, i.product_id AS "productId", COALESCE(p.name, i.label) AS name, p.brand,
         p.quantity AS "packQuantity", p.unit, c.slug AS category, i.quantity, i.checked
       FROM list_items i LEFT JOIN products p ON p.id = i.product_id LEFT JOIN categories c ON c.id = p.category_id
       WHERE i.list_id = $1 ORDER BY i.checked, c.position NULLS LAST, i.created_at, i.id`, [listId]),
  ]);
  const l = list.rows[0];
  if (!l) throw notFound("Liste");
  return {
    id: l.id as string, name: l.name as string, role, updatedAt: l.updated_at,
    inviteToken: role === "owner" ? (l.invite_token as string | null) : null,
    members: members.rows, items: items.rows,
  };
}

export async function addItem(db: Db, listId: string, userId: string, item: { productId?: number; label?: string; quantity: number }) {
  await transaction(db, async (tx) => {
    await access(tx, listId, userId);
    await touch(tx, listId); // verrouille la liste : la limite ci-dessous reste exacte
    const { count } = (await tx.query("SELECT count(*) FROM list_items WHERE list_id = $1", [listId])).rows[0];
    if (count >= MAX_ITEMS) throw new AppError(409, `Une liste contient au plus ${MAX_ITEMS} articles.`);
    if (item.productId && !(await tx.query("SELECT 1 FROM products WHERE id = $1", [item.productId])).rowCount) throw notFound("Produit");
    // Ajouter un produit déjà présent augmente sa quantité et le remet à acheter.
    await tx.query(
      `INSERT INTO list_items (list_id, product_id, label, quantity) VALUES ($1, $2, $3, $4)
       ON CONFLICT (list_id, product_id) DO UPDATE SET
         quantity = LEAST(999, CASE WHEN list_items.checked THEN excluded.quantity ELSE list_items.quantity + excluded.quantity END),
         checked = false`,
      [listId, item.productId ?? null, item.productId ? null : (item.label ?? null), item.quantity],
    );
  });
}

export async function updateItem(db: Db, listId: string, userId: string, itemId: string, patch: { quantity?: number; checked?: boolean; productId?: number }) {
  await access(db, listId, userId);
  if (patch.productId) await replaceable(db, listId, itemId, patch.productId);
  const { rowCount } = await db.query(
    "UPDATE list_items SET quantity = COALESCE($3, quantity), checked = COALESCE($4, checked), product_id = COALESCE($5, product_id) WHERE id = $1 AND list_id = $2",
    [itemId, listId, patch.quantity ?? null, patch.checked ?? null, patch.productId ?? null],
  );
  if (!rowCount) throw notFound("Article");
  await touch(db, listId);
}

/** Un article écrit à la main n'a pas d'équivalent, et un produit n'apparaît qu'une fois par liste. */
async function replaceable(db: Queryable, listId: string, itemId: string, productId: number) {
  const { rows } = await db.query<{ id: string; product_id: number | null }>(
    "SELECT id, product_id FROM list_items WHERE list_id = $1 AND (id = $2 OR product_id = $3)", [listId, itemId, productId]);
  if (!rows.some((r) => r.id === itemId && r.product_id !== null)) throw notFound("Article");
  if (rows.some((r) => r.id !== itemId)) throw new AppError(409, "Ce produit est déjà dans la liste.");
  if (!(await db.query("SELECT 1 FROM products WHERE id = $1", [productId])).rowCount) throw notFound("Produit");
}

export async function removeItem(db: Db, listId: string, userId: string, itemId: string) {
  await access(db, listId, userId);
  await db.query("DELETE FROM list_items WHERE id = $1 AND list_id = $2", [itemId, listId]);
  await touch(db, listId);
}

export async function setSharing(db: Db, listId: string, userId: string, enabled: boolean) {
  await access(db, listId, userId, true);
  const token = enabled ? randomBytes(16).toString("base64url") : null;
  await db.query("UPDATE lists SET invite_token = $2 WHERE id = $1", [listId, token]);
  return { inviteToken: token };
}

export async function joinList(db: Db, token: string, userId: string) {
  const list = (await db.query("SELECT id FROM lists WHERE invite_token = $1", [token])).rows[0];
  if (!list) throw new AppError(404, "Cette invitation n'est plus valable.");
  await db.query("INSERT INTO list_members VALUES ($1, $2, 'editor') ON CONFLICT DO NOTHING", [list.id, userId]);
  return { id: list.id as string };
}

/** Retirer quelqu'un ferme aussi le lien, sinon la personne pourrait revenir aussitôt. */
export async function removeMember(db: Db, listId: string, userId: string, memberId: string) {
  const self = memberId === userId;
  const role = await access(db, listId, userId, !self);
  if (self && role === "owner") throw new AppError(400, "Supprimez la liste au lieu de la quitter.");
  await transaction(db, async (tx) => {
    await tx.query("DELETE FROM list_members WHERE list_id = $1 AND user_id = $2 AND role <> 'owner'", [listId, memberId]);
    if (!self) await tx.query("UPDATE lists SET invite_token = NULL WHERE id = $1", [listId]);
  });
}

export async function estimateBasket(
  db: Db, listId: string, userId: string,
  options: { area: string; position: Position | null; costPerKm: number; maxStores: number },
) {
  const list = await getList(db, listId, userId);
  const items = list.items.filter((i) => i.productId && !i.checked);
  const [{ products }, stores] = await Promise.all([
    searchProducts(db, { ids: items.map((i) => i.productId), area: options.area, limit: MAX_ITEMS }, options.position),
    db.query("SELECT id, name, lat, lng FROM stores WHERE area = $1", [options.area]),
  ]);
  const byId = new Map(products.map((p) => [p.id, p]));
  const current = (prices: ProductSummary["prices"] = []) => new Map(prices.filter((p) => p.current).map((p) => [p.storeId, p.amount]));
  const lines = items.map((i): BasketLine => ({ productId: i.productId, quantity: i.quantity, prices: current(byId.get(i.productId)?.prices) }));
  const places = stores.rows.map((s): BasketStore => ({
    id: s.id, distanceKm: options.position && s.lat !== null && s.lng !== null ? distanceKm(options.position, s) : null,
  }));
  const result = optimizeBasket(lines, places, options.costPerKm, options.maxStores);

  const candidates = await similarProducts(db, listId);
  const prices = await loadPrices(db, candidates.map((c) => c.id), null, new Date(), options.area);
  const swaps = cheaperSwaps(items.map((i) => ({ id: i.productId, name: i.name, brand: i.brand, packQuantity: i.packQuantity, unit: i.unit })),
    candidates, lines, new Map([...prices].map(([id, list]) => [id, current(list)])), places, options.costPerKm, options.maxStores, result);
  const describe = (list: typeof swaps.single) => list.map(({ from, to, ...swap }) => ({
    ...swap, itemId: items.find((i) => i.productId === from)!.id as string, product: candidates.find((c) => c.id === to)! }));
  return {
    ...result,
    swaps: { single: describe(swaps.single), split: describe(swaps.split) },
    itemCount: items.length,
    // Articles libres : comptés à part pour que le total ne paraisse pas complet.
    freeTextCount: list.items.filter((i) => !i.productId && !i.checked).length,
    stores: stores.rows.map((s) => ({ id: s.id as number, name: s.name as string })),
    products: products.map((p) => ({ id: p.id, name: p.name, brand: p.brand })),
  };
}

/** Produits au nom proche de ceux à acheter, absents de la liste. Un produit de démonstration ne remplace jamais un vrai. */
async function similarProducts(db: Db, listId: string): Promise<Item[]> {
  const { rows } = await db.query(
    `SELECT DISTINCT q.id, q.name, q.brand, q.quantity AS "packQuantity", q.unit
     FROM list_items i JOIN products p ON p.id = i.product_id
     JOIN products q ON q.category_id = p.category_id AND q.unit = p.unit AND q.is_demo = p.is_demo
       AND similarity(normalize_text(q.name), normalize_text(p.name)) > 0.3
     WHERE i.list_id = $1 AND NOT i.checked
       AND NOT EXISTS (SELECT 1 FROM list_items x WHERE x.list_id = $1 AND x.product_id = q.id)
     ORDER BY q.id LIMIT 2000`, [listId]);
  return rows;
}
