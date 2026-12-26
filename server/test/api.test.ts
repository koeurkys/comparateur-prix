import { saveCompanies } from "../src/services/companies.js";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, loggedUrl } from "../src/app.js";
import { removeDemo, seedDemo } from "../src/cli/seed-demo.js";
import { createPool, type Db, migrate } from "../src/db.js";
import { submitPrice } from "../src/prices/ingest.js";

// Ces tests vident la base : ils exigent une base dédiée, jamais DATABASE_URL.
const url = process.env.TEST_DATABASE_URL ?? "postgres://prix:prix@localhost:5432/prix_test";
let db: Db, app: FastifyInstance;

type Client = { token: string; id: string };
async function call(method: string, path: string, body?: unknown, as?: Client) {
  const res = await app.inject({
    method: method as "GET", url: path, payload: body as object | undefined,
    headers: as ? { authorization: `Bearer ${as.token}` } : {},
  });
  return { status: res.statusCode, body: res.json(), cookies: res.cookies };
}
let n = 0;
async function signUp(admin = false): Promise<Client> {
  const email = `personne${++n}@test.pf`;
  const r = await call("POST", "/api/auth/register", { email, password: "motdepasse-long", displayName: `Personne ${n}` });
  expect(r.status).toBe(200);
  if (admin) await db.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
  return { token: r.body.token, id: r.body.user.id };
}
const addStore = async (as: Client, name: string, over = {}) =>
  (await call("POST", "/api/stores", { name, area: "Tahiti", lat: -17.54, lng: -149.56, ...over }, as)).body.id as number;
const addProduct = async (as: Client, name: string, over = {}) =>
  (await call("POST", "/api/products", { name, brand: "Test", category: "epicerie-salee", quantity: 500, unit: "g", ...over }, as)).body.id as number;
const getPrices = async (id: number) => (await call("GET", `/api/products/${id}`)).body.product.prices;

beforeAll(async () => {
  db = createPool(url);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await migrate(db);
  app = await buildApp(db, { rateLimit: false });
});
afterAll(async () => {
  await app.close();
  await db.end();
});

it("les migrations ne s'appliquent qu'une fois", async () => {
  expect(await migrate(db)).toEqual([]);
});

describe("comptes", () => {
  it("inscrit, connecte et déconnecte", async () => {
    const user = await signUp();
    expect((await call("GET", "/api/me", undefined, user)).body.user.id).toBe(user.id);
    const login = await call("POST", "/api/auth/login", { email: `PERSONNE${n}@test.pf`, password: "motdepasse-long" });
    expect(login.status).toBe(200);
    expect(login.cookies[0]).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    expect((await call("POST", "/api/auth/login", { email: `personne${n}@test.pf`, password: "faux" })).status).toBe(401);
    expect((await call("POST", "/api/auth/register", { email: `personne${n}@test.pf`, password: "motdepasse-long", displayName: "X" })).status).toBe(409);
    await call("POST", "/api/auth/logout", undefined, user);
    expect((await call("GET", "/api/me", undefined, user)).body.user).toBeNull();
  });
  it("supprime le compte et ses listes, mais garde les relevés anonymes", async () => {
    const admin = await signUp(true), user = await signUp();
    const store = await addStore(admin, "Suppression"), product = await addProduct(user, "Produit gardé");
    await call("POST", "/api/prices", { productId: product, storeId: store, amount: 100 }, user);
    const list = (await call("POST", "/api/lists", { name: "À supprimer" }, user)).body.id;
    expect((await call("POST", "/api/me/delete", { password: "non" }, user)).status).toBe(403);
    expect((await call("POST", "/api/me/delete", { password: "motdepasse-long" }, user)).status).toBe(200);
    expect((await db.query("SELECT 1 FROM lists WHERE id = $1", [list])).rowCount).toBe(0);
    expect(await getPrices(product)).toHaveLength(1);
  });
});

describe("prix", () => {
  let admin: Client, a: Client, b: Client, store: number, other: number;
  beforeAll(async () => {
    admin = await signUp(true); a = await signUp(); b = await signUp();
    store = await addStore(admin, "Alpha"); other = await addStore(admin, "Beta");
  });
  const post = (as: Client, productId: number, storeId: number, amount: number, over = {}) =>
    call("POST", "/api/prices", { productId, storeId, amount, ...over }, as);

  it("réserve l'ajout de magasins à l'équipe et l'ajout de prix aux personnes connectées", async () => {
    expect((await call("POST", "/api/stores", { name: "X", area: "Y", lat: null, lng: null }, a)).status).toBe(403);
    expect((await call("POST", "/api/prices", { productId: 1, storeId: 1, amount: 1 })).status).toBe(401);
  });
  it("réunit les déclinaisons d'une même page de magasin", async () => {
    const ids = [await addProduct(a, "Vernis - rouge", { unit: "piece", quantity: 1 }), await addProduct(a, "Vernis - bleu", { unit: "piece", quantity: 1 })];
    await post(a, ids[0]!, store, 900); await post(a, ids[1]!, store, 700);
    const source = (await db.query("SELECT id FROM sources WHERE code = 'site-adopt'")).rows[0].id;
    await db.query("INSERT INTO collected_pages (source_id, url) VALUES ($1, 'https://exemple.pf/vernis')", [source]);
    for (const id of ids) await db.query("INSERT INTO collected_products VALUES ($1, $2, 'https://exemple.pf/vernis', $3)", [source, String(id), id]);
    const grouped = (await call("GET", "/api/products?q=vernis&grouped=true")).body;
    expect(grouped).toMatchObject({ total: 1, products: [{ id: ids[1], variants: { count: 2, name: "Vernis", from: true } }] });
    expect((await call("GET", "/api/products?q=vernis")).body.total).toBe(2);
    for (const size of ["30 ml", "75ML"]) {
      const id = await addProduct(a, `Eau vanille ${size}`, { unit: "ml", quantity: 30 });
      await db.query("INSERT INTO collected_pages (source_id, url) VALUES ($1, $2)", [source, `https://exemple.pf/${id}`]);
      await db.query("INSERT INTO collected_products VALUES ($1, $2, $3, $4)", [source, String(id), `https://exemple.pf/${id}`, id]);
    }
    expect((await call("GET", "/api/products?q=vanille&grouped=true")).body).toMatchObject({ total: 1, products: [{ variants: { count: 2, name: "Eau vanille" } }] });
    expect((await call("GET", `/api/products/${ids[0]}`)).body.variants).toEqual([{ id: ids[1], label: "bleu", amount: 700 }, { id: ids[0], label: "rouge", amount: 900 }]);
  });
  it("devient vérifié quand une autre personne confirme, pas quand la même insiste", async () => {
    const p = await addProduct(a, "Confirmation");
    expect((await post(a, p, store, 200)).body).toMatchObject({ outcome: "accepted", confidence: 60 });
    await post(a, p, store, 200);
    expect((await getPrices(p))[0]).toMatchObject({ status: "recent", unitPrice: 400 });
    expect((await post(b, p, store, 200)).body).toMatchObject({ outcome: "confirmed", confidence: 80 });
    expect((await getPrices(p))[0]).toMatchObject({ status: "verified", amount: 200 });
    // La première personne revient : la confiance n'augmente plus.
    await db.query("UPDATE price_observations SET observed_at = observed_at - interval '2 days' WHERE product_id = $1", [p]);
    expect((await post(a, p, store, 200)).body.confidence).toBe(80 - 20);
  });
  it("met un prix aberrant en quarantaine jusqu'à la décision de l'équipe", async () => {
    const p = await addProduct(a, "Aberrant");
    await post(a, p, store, 200);
    const r = await post(b, p, store, 2000);
    expect(r.body.outcome).toBe("quarantined");
    expect((await getPrices(p))[0].amount).toBe(200);
    expect((await call("GET", "/api/admin/reviews", undefined, a)).status).toBe(403);
    expect((await call("GET", "/api/admin/reviews", undefined, admin)).body.reviews).toHaveLength(1);
    await call("POST", `/api/admin/reviews/${r.body.observationId}`, { accept: true }, admin);
    expect((await getPrices(p))[0]).toMatchObject({ amount: 2000, status: "verified" });
    expect((await call("POST", `/api/admin/reviews/${r.body.observationId}`, { accept: false }, admin)).status).toBe(404);
  });
  it("un relevé ancien complète l'historique sans remplacer le prix courant", async () => {
    const p = await addProduct(a, "Ancien");
    await post(a, p, store, 200);
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    await post(b, p, store, 180, { observedOn: old });
    expect((await getPrices(p))[0].amount).toBe(200);
    expect((await call("GET", `/api/products/${p}/history`)).body.points.map((x: any) => x.amount)).toEqual([180, 200]);
  });
  it("ne classe jamais un prix périmé comme le moins cher", async () => {
    const p = await addProduct(a, "Périmé");
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    await post(a, p, store, 100, { observedOn: old });
    await post(a, p, other, 150);
    const prices = await getPrices(p);
    expect(prices.map((x: any) => [x.amount, x.status])).toEqual([[150, "recent"], [100, "unverified"]]);
  });
  it("refuse une source non autorisée et une date future", async () => {
    const p = await addProduct(a, "Source");
    await expect(submitPrice(db, { productId: p, storeId: store, source: "dgae", amount: 1, observedAt: new Date() })).rejects.toThrow("pas encore autorisée");
    await expect(submitPrice(db, { productId: p, storeId: store, source: "user", amount: 1, observedAt: new Date(Date.now() + 9e7) })).rejects.toThrow("futur");
  });
  it("refuse une promotion incohérente", async () => {
    const p = await addProduct(a, "Promo");
    expect((await post(a, p, store, 200, { isPromo: true, regularAmount: 150 })).status).toBe(400);
    expect((await post(a, p, store, 90, { isPromo: true, regularAmount: 300, promoEndsOn: "2099-01-01" })).body.outcome).toBe("accepted");
    expect((await getPrices(p))[0].promo).toMatchObject({ percent: 70 });
  });
});

describe("recherche", () => {
  let admin: Client;
  beforeAll(async () => {
    admin = await signUp(true);
    await addProduct(admin, "Chocolat au lait", { gtin: "3017620422003", brand: "Délice" });
    await addProduct(admin, "Crème 100% entière");
  });
  const names = async (q: string) =>
    (await call("GET", `/api/products?q=${encodeURIComponent(q)}`)).body.products.map((p: any) => p.name);

  it("trouve par nom, marque, code-barres, sans accent et avec une faute", async () => {
    for (const q of ["chocolat", "delice", "lait choco", "chocolta", "3017620422003", "CHOCOLÀT"]) expect(await names(q), q).toContain("Chocolat au lait");
    expect(await names("creme")).toEqual(["Crème 100% entière"]);
    expect(await names("xyzzy")).toEqual([]);
  });
  it("traite % et _ comme du texte", async () => {
    expect(await names("100%")).toEqual(["Crème 100% entière"]);
    expect(await names("_____")).toEqual([]);
  });
  it("refuse un doublon", async () => {
    expect((await call("POST", "/api/products", { name: "CHOCOLAT au lait", brand: "delice", category: "epicerie-salee", quantity: 500, unit: "g" }, admin)).status).toBe(409);
  });
});

describe("listes", () => {
  it("partage, synchronise et protège", async () => {
    const owner = await signUp(), friend = await signUp(), stranger = await signUp();
    const id = (await call("POST", "/api/lists", { name: "Semaine" }, owner)).body.id;
    expect((await call("GET", `/api/lists/${id}`, undefined, stranger)).status).toBe(404);
    expect((await call("GET", "/api/lists/pas-un-id", undefined, owner)).status).toBe(404);

    const { inviteToken } = (await call("POST", `/api/lists/${id}/share`, { enabled: true }, owner)).body;
    expect((await call("POST", "/api/lists/join", { token: inviteToken }, friend)).body.id).toBe(id);
    const p = await addProduct(owner, "Partagé");
    await call("POST", `/api/lists/${id}/items`, { productId: p, quantity: 2 }, friend);
    await call("POST", `/api/lists/${id}/items`, { productId: p }, owner);
    await call("POST", `/api/lists/${id}/items`, { label: "Pain" }, owner);
    const list = (await call("GET", `/api/lists/${id}`, undefined, friend)).body.list;
    expect(list.items.map((i: any) => [i.name, i.quantity])).toEqual([["Partagé", 3], ["Pain", 1]]);
    expect(list.inviteToken).toBeNull();
    await call("PATCH", `/api/lists/${id}/items/${list.items[0].id}`, { checked: true }, friend);
    expect((await call("GET", "/api/lists", undefined, owner)).body.lists[0]).toMatchObject({ itemCount: 2, checkedCount: 1, memberCount: 2 });

    // Un article d'une autre liste reste hors d'atteinte.
    const mine = (await call("POST", "/api/lists", { name: "Autre" }, stranger)).body.id;
    expect((await call("PATCH", `/api/lists/${mine}/items/${list.items[0].id}`, { quantity: 9 }, stranger)).status).toBe(404);

    expect((await call("DELETE", `/api/lists/${id}`, undefined, friend)).status).toBe(403);
    await call("DELETE", `/api/lists/${id}/members/${friend.id}`, undefined, owner);
    expect((await call("GET", `/api/lists/${id}`, undefined, friend)).status).toBe(404);
    expect((await call("POST", "/api/lists/join", { token: inviteToken }, friend)).status).toBe(404);
  });
  it("estime le panier en ignorant les articles cochés et libres", async () => {
    const admin = await signUp(true);
    const s1 = await addStore(admin, "Panier 1", { area: "Moorea" }), s2 = await addStore(admin, "Panier 2", { area: "Moorea" });
    const p1 = await addProduct(admin, "Article un"), p2 = await addProduct(admin, "Article deux");
    for (const [p, s, amount] of [[p1, s1, 100], [p1, s2, 130], [p2, s1, 300], [p2, s2, 250]]) await call("POST", "/api/prices", { productId: p, storeId: s, amount }, admin);
    const id = (await call("POST", "/api/lists", { name: "Panier" }, admin)).body.id;
    for (const item of [{ productId: p1, quantity: 2 }, { productId: p2 }, { label: "Fleurs" }]) await call("POST", `/api/lists/${id}/items`, item, admin);
    const basket = (await call("GET", `/api/lists/${id}/basket?area=Moorea`, undefined, admin)).body;
    expect(basket).toMatchObject({ bestStoreId: s1, itemCount: 2, freeTextCount: 1, splitSavings: 50, split: { total: 450 } });
    expect(basket.singleStore[0].total).toBe(500);
  });
  it("propose un équivalent moins cher et le remplace sur demande", async () => {
    const admin = await signUp(true);
    const store = await addStore(admin, "Panier équivalents", { area: "Huahine" });
    const dear = await addProduct(admin, "Lessive douce Alpha"), cheap = await addProduct(admin, "Lessive douce Beta"), other = await addProduct(admin, "Lessive noire");
    await db.query("UPDATE products SET brand = split_part(name, ' ', 3) WHERE id = ANY($1)", [[dear, cheap]]);
    for (const [p, amount] of [[dear, 900], [cheap, 600], [other, 100]]) await call("POST", "/api/prices", { productId: p, storeId: store, amount }, admin);
    const id = (await call("POST", "/api/lists", { name: "Équivalents" }, admin)).body.id;
    await call("POST", `/api/lists/${id}/items`, { productId: dear, quantity: 2 }, admin);
    await call("POST", `/api/lists/${id}/items`, { label: "Fleurs" }, admin);
    const basket = async () => (await call("GET", `/api/lists/${id}/basket?area=Huahine`, undefined, admin)).body;

    const { swaps } = await basket();
    expect(swaps.single).toHaveLength(1);
    expect(swaps.single[0]).toMatchObject({ quantity: 2, savings: 600, total: 1200, product: { id: cheap, brand: "Beta" } });
    expect(swaps.split[0]).toMatchObject({ savings: 600, total: 1200 });
    const items = async () => (await call("GET", `/api/lists/${id}`, undefined, admin)).body.list.items;
    const [item, label] = await items();
    expect(swaps.single[0].itemId).toBe(item.id);

    const replace = (itemId: string, productId: number, user = admin) => call("PATCH", `/api/lists/${id}/items/${itemId}`, { productId, quantity: 2 }, user);
    expect((await replace(label.id, cheap)).status).toBe(404);
    expect((await replace(item.id, 999_999)).status).toBe(404);
    expect((await replace(item.id, cheap, await signUp())).status).toBe(404);
    expect((await replace(item.id, cheap)).status).toBe(200);
    expect((await items())[0]).toMatchObject({ id: item.id, productId: cheap, quantity: 2 });
    const after = await basket();
    expect(after.singleStore[0].total).toBe(1200);
    expect(after.swaps).toEqual({ single: [], split: [] });

    await call("POST", `/api/lists/${id}/items`, { productId: dear }, admin);
    expect((await replace(item.id, dear)).status).toBe(409);
  });
});

it("la démonstration se charge deux fois et se retire sans toucher au reste", async () => {
  const count = async () => (await db.query("SELECT (SELECT count(*) FROM products) AS p, (SELECT count(*) FROM price_observations) AS o")).rows[0];
  const before = await count();
  await seedDemo(db);
  const loaded = await count();
  await seedDemo(db);
  expect(await count()).toEqual(loaded);
  // Seules restent les promotions qui battent aussi les prix des autres magasins, de la plus forte à la plus faible.
  const offers = (await call("GET", "/api/products?area=Tahiti&promoOnly=true&sort=discount")).body.products;
  const percents = offers.map((p: any) => p.prices[0].promo.percent);
  expect(percents.length).toBeGreaterThan(3);
  expect(percents).toEqual([...percents].sort((x, y) => y - x));
  await removeDemo(db);
  expect(await count()).toEqual(before);
});

it("la limite d'essais est propre à chaque visiteur derrière les relais de l'hébergeur", async () => {
  process.env.TRUSTED_PROXIES = "3";
  const hosted = await buildApp(db);
  delete process.env.TRUSTED_PROXIES;
  const remaining = async (forwarded: string) =>
    Number((await hosted.inject({ url: "/api/health", headers: { "x-forwarded-for": `${forwarded}, 172.68.0.1, 10.0.0.1` } })).headers["x-ratelimit-remaining"]);
  expect(await remaining("198.51.100.1")).toBe(299);
  expect(await remaining("198.51.100.2")).toBe(299);
  // Une adresse ajoutée par le visiteur lui-même ne remet pas son compteur à zéro.
  expect(await remaining("203.0.113.9, 198.51.100.1")).toBe(298);
  await hosted.close();
});

it("compare les enseignes et retrouve toutes leurs offres", async () => {
  const admin = await signUp(true);
  const area = "Raiatea";
  const [a1, a2, b] = [await addStore(admin, "Alpha nord", { area, chain: "Alpha" }), await addStore(admin, "Alpha sud", { area, chain: "Alpha" }), await addStore(admin, "Bêta", { area })];
  for (let i = 0; i < 5; i++) {
    const productId = await addProduct(admin, `Outil ${i}`, { category: "maison" });
    await call("POST", "/api/prices", { productId, storeId: i % 2 ? a1 : a2, amount: 800, ...(i === 0 && { isPromo: true, regularAmount: 1000 }) }, admin);
    await call("POST", "/api/prices", { productId, storeId: b, amount: 1200 }, admin);
  }
  const { sellers, categories } = (await call("GET", `/api/sellers?area=${area}`)).body;
  expect(sellers.map((s: any) => [s.name, s.stores, s.percent, s.promos])).toEqual([["Alpha", 2, -20, 1], ["Bêta", 1, 20, 0]]);
  expect(categories).toEqual([{ slug: "maison", name: "Alpha", percent: -20 }]);
  const search = async (query: string) => (await call("GET", `/api/products?area=${area}&chainId=${sellers[0].chainId}${query}`)).body.total;
  expect(await search("")).toBe(5);
  expect(await search("&promoOnly=true")).toBe(1);
});

describe("prestations", () => {
  const familyId = async () => (await call("GET", "/api/trades")).body.families.find((f: any) => f.slug === "loisirs").id as number;
  const profile = { name: "Atelier", area: "Tahaa", description: "", address: "", phone: "" };

  it("un métier et ses critères s'ajoutent sans toucher au code", async () => {
    const admin = await signUp(true), pro = await signUp();
    const { id: tradeId } = (await call("POST", "/api/trades", { name: "Loueur de vélos", familyId: await familyId() }, pro)).body;
    // Proposé par un professionnel : utilisable sur sa fiche, invisible du public avant accord.
    expect((await call("GET", "/api/trades/loueur-de-velos")).status).toBe(404);
    expect((await call("POST", `/api/admin/trades/${tradeId}/approve`, {}, pro)).status).toBe(403);
    await call("POST", `/api/admin/trades/${tradeId}/approve`, {}, admin);
    const criterion = (await call("POST", `/api/admin/trades/${tradeId}/criteria`, { name: "Vélo", kind: "choice", options: ["Ville", "Électrique"] }, admin)).body.id;

    const providerId = (await call("POST", "/api/providers", profile, pro)).body.id;
    const add = (body: object, as = pro) => call("POST", `/api/providers/${providerId}/offers`, { tradeId, basis: "day", ...body }, as);
    expect((await add({ name: "Vélo de ville", amount: 1500, attributes: { [criterion]: ["Ville"] } })).status).toBe(201);
    expect((await add({ name: "Vélo électrique", amount: 3500, attributes: { [criterion]: ["Électrique"] } })).status).toBe(201);
    expect((await add({ name: "Fusée", amount: 1, attributes: { [criterion]: ["Fusée"] } })).status).toBe(400);
    expect((await add({ name: "Intrus", amount: 1 }, await signUp())).status).toBe(404);

    const prices = async (query = "") => (await call("GET", `/api/trades/loueur-de-velos?area=Tahaa${query}`)).body.providers.map((p: any) => p.price);
    expect(await prices()).toEqual([{ amount: 1500, basis: "day", minimum: true }]);
    expect(await prices(`&criteria=${encodeURIComponent(JSON.stringify({ [criterion]: "Électrique" }))}`)).toEqual([{ amount: 3500, basis: "day", minimum: false }]);
    expect((await call("GET", "/api/trades/loueur-de-velos?criteria=zut")).status).toBe(400);
  });

  it("garde l'historique d'un tarif et ne montre pas une fiche masquée", async () => {
    const admin = await signUp(true), pro = await signUp();
    const providerId = (await call("POST", "/api/providers", profile, pro)).body.id;
    expect((await call("POST", "/api/providers", profile, pro)).status).toBe(409);
    const tradeId = (await call("GET", "/api/trades")).body.families[0].trades[0].id;
    const body = { tradeId, name: "Coupe", basis: "fixed", amount: 3000 };
    const offerId = (await call("POST", `/api/providers/${providerId}/offers`, body, pro)).body.id;
    await call("PATCH", `/api/offers/${offerId}`, { ...body, name: "Coupe courte" }, pro);
    await call("PATCH", `/api/offers/${offerId}`, { ...body, amount: 3500 }, pro);
    expect((await db.query("SELECT amount FROM offer_prices WHERE offer_id = $1 ORDER BY observed_at", [offerId])).rows.map((r) => r.amount)).toEqual([3000, 3500]);
    await call("POST", `/api/admin/providers/${providerId}/visibility`, { hidden: true }, admin);
    expect((await call("GET", `/api/providers/${providerId}`)).status).toBe(404);
    expect((await call("GET", `/api/providers/${providerId}`, undefined, pro)).body.provider.canEdit).toBe(true);
  });

  it("n'accepte que de vraies photos JPEG, envoyées par le propriétaire", async () => {
    const pro = await signUp();
    const providerId = (await call("POST", "/api/providers", profile, pro)).body.id;
    const send = (payload: Buffer, as: Client) => app.inject({ method: "POST", url: `/api/providers/${providerId}/photos`, payload, headers: { "content-type": "image/jpeg", authorization: `Bearer ${as.token}` } });
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
    expect((await send(Buffer.from("<script>".repeat(30)), pro)).statusCode).toBe(400);
    expect((await send(jpeg, await signUp())).statusCode).toBe(404);
    expect((await send(Buffer.concat([jpeg, Buffer.alloc(600_000)]), pro)).statusCode).toBe(413);
    const photo = (await send(jpeg, pro)).json().id;
    const res = await app.inject(`/api/photos/${photo}`);
    expect([res.statusCode, res.headers["content-type"], res.rawPayload.equals(jpeg)]).toEqual([200, "image/jpeg", true]);
  });

  it("liste les entreprises sans tarif, met l'annuaire à jour et respecte une fiche masquée", async () => {
    const admin = await signUp(true);
    const company = (ref: string, name: string) => ({ ref, name, area: "Hao", town: "Hao", activities: ["9602A"] });
    const names = async () => (await call("GET", "/api/trades/coiffeur/directory?area=Hao")).body.providers.map((p: any) => p.name);
    await saveCompanies(db, [company("1", "Salon A"), company("2", "Salon B"), company("3", "Salon C")]);
    expect(await names()).toEqual(["Salon A", "Salon B", "Salon C"]);
    const { id } = (await call("GET", "/api/trades/coiffeur/directory?area=Hao&q=salon a")).body.providers[0];
    expect((await call("GET", `/api/providers/${id}`)).body.provider).toMatchObject({ offers: [], source: { license: "ODbL" }, trades: [{ slug: "coiffeur" }] });
    await call("POST", `/api/admin/providers/${id}/visibility`, { hidden: true }, admin);
    await saveCompanies(db, [company("1", "Salon A"), company("2", "Salon Bis")]);
    expect(await names()).toEqual(["Salon Bis"]);
    // Un fichier vide ou tronqué ne vide pas l'annuaire.
    await expect(saveCompanies(db, [])).rejects.toThrow(/incomplet/);
    expect(await names()).toEqual(["Salon Bis"]);
  });
});

describe("sécurité", () => {
  const login = (target: FastifyInstance, url: string, email: string, ip: string, password = "faux") =>
    target.inject({ method: "POST", url, payload: { email, password }, remoteAddress: ip });

  it("une adresse écrite autrement n'échappe pas à la limite d'essais", async () => {
    const limited = await buildApp(db);
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await login(limited, "/%61pi/auth/login", `inconnu${i}@test.pf`, "198.51.100.7")).statusCode);
    expect(codes).toEqual([...Array(10).fill(401), 429]);
    await limited.close();
  });
  it("bloque les essais sur un compte même en changeant d'adresse IP, et pas les autres comptes", async () => {
    await signUp();
    const email = `personne${n}@test.pf`;
    await signUp();
    const tries = await Promise.all(Array.from({ length: 20 }, (_, i) => login(app, "/api/auth/login", email.toUpperCase(), `10.1.0.${i}`)));
    expect(tries.every((r) => r.statusCode === 401)).toBe(true);
    expect((await login(app, "/api/auth/login", email, "10.2.0.1", "motdepasse-long")).statusCode).toBe(429);
    expect((await login(app, "/api/auth/login", `personne${n}@test.pf`, "10.2.0.1", "motdepasse-long")).statusCode).toBe(200);
  });
  it("changer de mot de passe déconnecte les autres appareils", async () => {
    const here = await signUp();
    const email = `personne${n}@test.pf`;
    const elsewhere = { id: here.id, token: (await call("POST", "/api/auth/login", { email, password: "motdepasse-long" })).body.token };
    const change = (current: string, password: string) => call("POST", "/api/me/password", { current, password }, here);
    expect((await change("faux", "nouveau-mot-de-passe")).status).toBe(403);
    expect((await change("motdepasse-long", "1234567890")).status).toBe(400);
    expect((await change("motdepasse-long", "nouveau-mot-de-passe")).status).toBe(200);
    expect((await call("GET", "/api/me", undefined, here)).body.user.id).toBe(here.id);
    expect((await call("GET", "/api/me", undefined, elsewhere)).body.user).toBeNull();
    expect((await call("POST", "/api/auth/login", { email, password: "motdepasse-long" })).status).toBe(401);
    expect((await call("POST", "/api/auth/login", { email, password: "nouveau-mot-de-passe" })).status).toBe(200);
  });
  it("une personne seule ne déplace pas un prix par étapes ni par une fausse promotion", async () => {
    const admin = await signUp(true), user = await signUp();
    const storeId = await addStore(admin, "Étapes"), elsewhere = await addStore(admin, "Étapes ailleurs"), productId = await addProduct(admin, "Étapes");
    const post = async (as: Client, amount: number, over = {}) => (await call("POST", "/api/prices", { productId, storeId, amount, ...over }, as)).body;
    await post(admin, 1000);
    expect((await post(user, 400)).outcome).toBe("accepted");
    const second = await post(user, 150);
    expect(second.outcome).toBe("quarantined");
    expect((await post(user, 1, { isPromo: true, regularAmount: 1000 })).outcome).toBe("quarantined");
    expect((await post(user, 500, { storeId: elsewhere })).outcome).toBe("accepted");
    expect((await post(user, 180, { storeId: elsewhere })).outcome).toBe("quarantined");
    // Une fois accepté par l'équipe, le nouveau prix sert de référence.
    await call("POST", `/api/admin/reviews/${second.observationId}`, { accept: true }, admin);
    expect((await post(user, 160)).outcome).toBe("accepted");
  });
  it("une fiche masquée ne revient pas en la supprimant puis en la recréant", async () => {
    const admin = await signUp(true), pro = await signUp();
    const profile = { name: "Masquée", area: "Tahaa" };
    const { id } = (await call("POST", "/api/providers", profile, pro)).body;
    await call("POST", `/api/admin/providers/${id}/visibility`, { hidden: true }, admin);
    expect((await call("DELETE", `/api/providers/${id}`, undefined, pro)).status).toBe(403);
    expect((await call("POST", "/api/providers", profile, pro)).status).toBe(409);
    expect((await call("DELETE", `/api/providers/${id}`, undefined, admin)).status).toBe(200);
  });
  it("refuse proprement un caractère nul et ne laisse rien de personnel en cache ou dans les journaux", async () => {
    const user = await signUp();
    expect((await call("GET", "/api/products?q=%00")).status).toBe(400);
    expect((await call("POST", "/api/lists", { name: "a\u0000b" }, user)).status).toBe(400);
    expect((await app.inject("/api/me")).headers["cache-control"]).toBe("no-store");
    expect(loggedUrl("/api/stores?lat=-17.541&lng=-149.566")).toBe("/api/stores");
    expect(loggedUrl("/rejoindre/jeton-secret?x=1")).toBe("/rejoindre/…");
  });
});
