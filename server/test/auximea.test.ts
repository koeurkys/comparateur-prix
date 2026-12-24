import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool, type Db, migrate } from "../src/db.js";
import { Auximea } from "../src/services/auximea.js";

const uuid = (n: number) => `01a2a21c-cd96-70bb-90fe-b5802bc3${n.toString(16).padStart(4, "0")}`;
const OWNER = uuid(900), OTHER = uuid(901), WEB = uuid(500), SALE = uuid(501);
const LATER = "2099-01-01T00:00:00.000Z";
const ad = (n: number, over = {}) => ({
  id: uuid(n), ownerId: OWNER, owner: { name: "Nom Privé", image: "https://exemple.pf/photo.webp" }, categoryId: WEB, status: "published", title: `Site ${n}`, description: "Site vitrine",
  pricingMode: "fixed", priceAmount: 5000, currency: "XPF", city: "Faa’a", location: { latitude: -17.5, longitude: -149.5 }, durationMinutes: null, updatedAt: new Date().toISOString(), expiresAt: LATER, ...over,
});

/** Une fausse Auximea : deux annonces par page. */
function fake(ads: ReturnType<typeof ad>[], hidden: number[] = []) {
  const state = { calls: 0, down: false };
  const get = (async (input: string) => {
    state.calls++;
    if (state.down) throw new Error("panne");
    const url = new URL(input), n = Number(url.searchParams.get("page"));
    if (url.pathname === "/v1/categories") return Response.json({ items: [{ id: WEB, slug: "creation-site" }, { id: SALE, slug: "vente-maison" }] });
    if (url.pathname === "/v1/listings/sitemap") return Response.json({ items: ads.filter((a) => !hidden.some((h) => uuid(h) === a.id)).map(({ id }) => ({ id })) });
    return Response.json({ items: ads.slice((n - 1) * 2, n * 2), page: n, hasMore: ads.length > n * 2 });
  }) as unknown as typeof fetch;
  return { get, state };
}
const names = async (a: Auximea, area?: string) => (await a.listings("site-internet", area)).map((l) => l.offer.name);

describe("annonces d'Auximea", () => {
  it("retient les services publics et comparables, sur toutes les pages", async () => {
    const { get } = fake([
      ad(1), ad(2, { categoryId: SALE }), ad(3, { pricingMode: "exchange", priceAmount: null }), ad(4, { status: "paused" }), ad(5, { expiresAt: "2020-01-01T00:00:00.000Z" }),
      ad(6, { city: "Ailleurs" }), ad(7), { ...ad(8), title: null as unknown as string }, ad(9, { city: "Bora-Bora", pricingMode: "negotiable", priceAmount: null }),
    ], [7]);
    const auximea = new Auximea("all", (err) => { throw err; }, get);
    expect(await names(auximea)).toEqual(["Site 1", "Site 9"]);
    expect(await names(auximea, "Bora Bora")).toEqual(["Site 9"]);
    expect((await auximea.listings("site-internet", "Tahiti"))[0]).toMatchObject({ url: `https://auximea.com/annonces/${uuid(1)}`, offer: { basis: "fixed", amount: 5000 } });
  });

  it("ne montre que les membres choisis, et n'appelle pas Auximea quand la liaison est coupée", async () => {
    const { get, state } = fake([ad(1), ad(2, { ownerId: OTHER })]);
    expect(await names(new Auximea(new Set([OTHER]), undefined, get))).toEqual(["Site 2"]);
    state.calls = 0;
    expect(await names(new Auximea(new Set(), undefined, get))).toEqual([]);
    expect(state.calls).toBe(0);
  });

  it("garde la dernière lecture une heure en cas de panne, sans insister", async () => {
    let now = Date.now();
    const { get, state } = fake([ad(1)]);
    const auximea = new Auximea("all", undefined, get, () => now);
    expect(await names(auximea)).toEqual(["Site 1"]);
    state.down = true;
    now += 11 * 60_000;
    expect(await names(auximea)).toEqual(["Site 1"]);
    now += 50 * 60_000;
    expect(await names(auximea)).toEqual([]);
    state.calls = 0;
    expect(await names(auximea)).toEqual([]);
    expect(state.calls).toBe(0);
    state.down = false;
    now += 2 * 60_000;
    expect(await names(auximea)).toEqual(["Site 1"]);
  });
});

describe("dans les prestations", () => {
  let db: Db, app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    db = createPool(process.env.TEST_DATABASE_URL ?? "postgres://prix:prix@localhost:5432/prix_test");
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await migrate(db);
    const { get } = fake([ad(1, { priceAmount: 9000 }), ad(2, { priceAmount: 3000 })]);
    app = await buildApp(db, { rateLimit: false, auximea: new Auximea("all", undefined, get) });
  });
  afterAll(async () => { await app.close(); await db.end(); });

  it("classe les annonces avec les fiches, par prix, sans le nom de l'auteur", async () => {
    const trade = (await db.query("SELECT id FROM trades WHERE slug = 'site-internet'")).rows[0].id;
    const pro = (await db.query("INSERT INTO providers (name, area) VALUES ('Agence', 'Tahiti') RETURNING id")).rows[0].id;
    await db.query("INSERT INTO offers (provider_id, trade_id, name, basis, amount) VALUES ($1, $2, 'Vitrine', 'fixed', 5000)", [pro, trade]);
    const res = await app.inject("/api/trades/site-internet?area=Tahiti");
    expect(res.json().providers.map((p: any) => [p.name, p.price.amount, p.url])).toEqual([
      ["Site 2", 3000, `https://auximea.com/annonces/${uuid(2)}`], ["Agence", 5000, null], ["Site 1", 9000, `https://auximea.com/annonces/${uuid(1)}`]]);
    expect(res.json().total).toBe(3);
    expect(res.body).not.toContain("Nom Privé");
    expect(res.body).not.toContain(OWNER);
    expect((await app.inject("/api/trades/site-internet?maxPrice=4000")).json().providers).toHaveLength(1);
  });
});
