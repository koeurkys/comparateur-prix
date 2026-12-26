import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getProduct, searchProducts } from "../src/catalog.js";
import { crawlDelay, robotsRules } from "../src/collect/robots.js";
import { collectSite, collectStatus, passOver, tryOut } from "../src/collect/run.js";
import { modelOf, packSize, type Site, SITES } from "../src/collect/sites.js";
import { createPool, type Db, migrate } from "../src/db.js";

const [ecash, adopt, tesa, menager, elien, phones] = SITES as [Site, Site, Site, Site, Site, Site];

const ecashPage = (product: object, currency = "XPF") => `<html><script>Shopify.currency = {"active":"${currency}","rate":"1.0"};</script>
<script id="shopify-features" type="application/json">{"a":1}</script>
<script type="application/json" id="ProductJson-product-template">${JSON.stringify({ type: "", description: "", compare_at_price: null, ...product })}</script></html>`;
const variant = (id: number, title: string, price: number, over = {}) => ({ id, title, price: price * 100, compare_at_price: null, available: true, barcode: null, ...over });
const adoptPage = (o: { name?: string; sku?: string; price?: string; list?: string; stock?: string; currency?: string }) => `<script type="application/ld+json" class="yoast">${JSON.stringify({ "@graph": [{ "@type": "WebPage" }, {
  "@type": "Product", name: o.name ?? "Coco lada Eau de parfum 30ml", sku: o.sku ?? "3701429800093", offers: [{ "@type": "Offer", availability: `https://schema.org/${o.stock ?? "InStock"}`,
    priceSpecification: [{ price: o.price ?? "2090", priceCurrency: o.currency ?? "XPF", valueAddedTaxIncluded: true },
      ...(o.list ? [{ price: o.list, priceCurrency: "XPF", valueAddedTaxIncluded: true, priceType: "https://schema.org/ListPrice" }] : [])] }] }] })}</script>`;
const attribute = (value: object) => JSON.stringify(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const tesaPage = (o: { name?: string; id?: string; price?: string; tracked?: number; list?: string; category?: string }) => `
<section id="product_detail" data-product-tracking-info="${attribute({ item_id: o.id ?? "8806096108420", item_name: o.name ?? "[DB476TXS] LG Lave-vaisselle 60 cm", item_category: o.category ?? "Soin du Linge", currency: "XPF", price: o.tracked ?? 159900 })}">
<span itemprop="price" style="display:none;">${o.price ?? "159900.0"}</span>
<span itemprop="listPrice" class="text-danger oe_default_price ${o.list ? "" : "d-none"}"><span class="oe_currency_value">${o.list ?? "159&nbsp;900"}</span>&nbsp;XPF</span>
<input type="hidden" class="product_id" name="product_id" value="30848">
<li data-attribute_name="Marque" class="variant_attribute"><select><option data-value_name="LG"></option></select></li><a id="add_to_cart">Ajouter</a></section>`;
const menagerPage = (o: { sku?: string; cls?: string; stock?: string; range?: boolean }) => `<div id="product-28034" class="product ${o.cls ?? "product_cat-lave-linges-tahiti"}"></div>
<script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "Product", name: "Lave-linge 9 kg &amp;amp; plus", sku: o.sku ?? "DB-476TXS", brand: { name: "Fisher &amp;amp; Paykel" }, offers: [o.range
  ? { "@type": "AggregateOffer", lowPrice: "14900", highPrice: "29900" }
  : { "@type": "Offer", availability: `https://schema.org/${o.stock ?? "InStock"}`, priceSpecification: [{ price: "124900", priceCurrency: "XPF", valueAddedTaxIncluded: true }] }] }] })}</script>`;

const elienPage = (id: number, name: string, price: string, per: string, stock: string, aisle = 26) => `<form action="/marketplace/add_article_to_caddie/${id}/">
<li class="breadcrumb-item"><a href="/marketplace/articlebysouscat/${aisle}/" class="link-secondary">Rayon</a></li>
          <li class="breadcrumb-item active" aria-current="page">${name}</li>
<h2>${name}</h2>
      <h4 class="mt-3"><span class="font-weight-bold">${price} XPF</span> <small>/${per}</small></h4>${stock}`;
const phone = (brand: string, model: string, price: string) => `<div class="tahiti-product d-flex"><div class="product-title"><strong>${brand}</strong>&nbsp;<span>${model}</span></div>
<p>Tarif avec un abonnement <strong>Vini</strong> 20 000 points</p><p><em>Tarif sans abonnement ${price}</em></p><p>*Tarif disponible pour 12 mois.</p></div>`;

describe("robots.txt", () => {
  it("suit la règle la plus précise et les jokers", () => {
    const can = robotsRules("User-agent: *\nDisallow: /admin\nAllow: /admin/aide # commentaire\nDisallow: /*?add-to-cart=\nDisallow: /*.pdf$\n\nUser-agent: autre\nDisallow: /", "bot");
    expect(["/", "/admin", "/admin/aide", "/p?add-to-cart=3", "/a.pdf", "/a.pdf?x"].map(can)).toEqual([true, false, true, false, false, true]);
  });
  it("applique le groupe qui nous nomme, et accepte une règle vide", () => {
    expect(robotsRules("User-agent: *\nDisallow:\n\nUser-agent: a\nUser-agent: Bot\nDisallow: /x", "bot")("/x")).toBe(false);
    expect(robotsRules("User-agent: *\nDisallow:", "bot")("/x")).toBe(true);
  });
});

describe("lecture des pages", () => {
  it("sépare les déclinaisons d'Ecash et signale l'occasion", () => {
    const items = ecash.parse(ecashPage({ title: "Apple iPad 8", variants: [
      variant(1, "A (Excellent état) / 32 Go / Gris sidéral", 49_990, { available: false }), variant(2, "A (Excellent état) / 32 Go + Cellular / Gris sidéral", 54_990, { compare_at_price: 7_499_000 })] }));
    expect(items).toMatchObject([
      { externalId: "1", amount: null },
      { externalId: "2", name: "Apple iPad 8 (occasion, excellent état, 32 Go + Cellular, Gris sidéral)", amount: 54_990, regularAmount: null, quantity: 1, unit: "piece" }]);
  });
  it("précise l'état quand la boutique le donne ailleurs, ou ne le donne pas", () => {
    const name = (title: string, description = "", option = "Default Title") => ecash.parse(ecashPage({ title, description, variants: [variant(1, option, 100)] }))[0]!.name;
    expect(name("FIFA 23 PS5", "<p>Jeu d'occasion</p>")).toBe("FIFA 23 PS5 (occasion)");
    expect(name("GOD OF WAR PS4")).toBe("GOD OF WAR PS4 (état non précisé)");
    expect(name("Samsung Galaxy S23", "", "128 Go / Noir / Produit neuf")).toBe("Samsung Galaxy S23 (128 Go, Noir, Produit neuf)");
    expect(name("Apple Magic TrackPad 2", "", "A+ (Comme neuf)")).toBe("Apple Magic TrackPad 2 (occasion, comme neuf)");
    expect(name("Apple iPad 10,9", "", "A+ (Excellent état) / 64 Go / Jaune")).toBe("Apple iPad 10,9 (occasion, excellent état, 64 Go, Jaune)");
    expect(name("Pèse-bagages")).toBe("Pèse-bagages");
  });
  it("écarte les réparations et refuse une autre devise ou une page inconnue", () => {
    expect(ecash.parse(ecashPage({ title: "Remplacer son écran d'iPhone", variants: [variant(1, "iPhone 7", 11_990)] }))).toEqual([]);
    expect(() => ecash.parse(ecashPage({ title: "X", variants: [variant(1, "Y", 10)] }, "EUR"))).toThrow();
    expect(() => ecash.parse("<html></html>")).toThrow();
    expect(() => adopt.parse("<html></html>")).toThrow();
  });
  it("lit le prix, la promotion et la contenance d'Adopt", () => {
    expect(adopt.parse(adoptPage({ name: "Rose &amp; musc 30 ml", price: "1590", list: "2090" }))).toEqual([
      { externalId: "3701429800093", name: "Rose & musc 30 ml", brand: "Adopt", gtin: "3701429800093", quantity: 30, unit: "ml", amount: 1590, regularAmount: 2090 }]);
    expect(adopt.parse(adoptPage({ stock: "OutOfStock" }))[0]!.amount).toBeNull();
    expect(() => adopt.parse(adoptPage({ currency: "EUR" }))).toThrow();
    expect(() => adopt.parse(adoptPage({ price: "12.5" }))).toThrow();
  });
  it("sépare les teintes d'un même article Adopt", () => {
    const shade = (sku: string, price: string) => ({ "@type": "Product", name: `Fard - ${sku.slice(-2)}`, sku, offers: { "@type": "Offer", priceSpecification: [{ price, priceCurrency: "XPF", valueAddedTaxIncluded: true }] } });
    const group = `<script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "ProductGroup", sku: "1", hasVariant: [shade("3701429841140", "1160"), shade("3701429841157", "1260")] }] })}</script>`;
    const form = (...stock: [string, boolean][]) => `<form class="variations_form" data-product_variations="${JSON.stringify(stock.map(([sku, is_in_stock]) => ({ sku, is_in_stock, availability_html: '<p class="stock">' }))).replace(/"/g, "&quot;")}">`;
    expect(adopt.parse(group + form(["3701429841140", true], ["3701429841157", true]))).toMatchObject([{ gtin: "3701429841140", amount: 1160 }, { gtin: "3701429841157", amount: 1260 }]);
    // Une teinte en rupture n'a plus de prix, et sans stock lisible on ne retient rien.
    expect(adopt.parse(group + form(["3701429841140", false], ["3701429841157", true]))).toMatchObject([{ amount: null }, { amount: 1260 }]);
    expect(() => adopt.parse(group)).toThrow();
    expect(() => adopt.parse(group + form(["3701429841157", true], ["3701429841140", true]))).toThrow();
  });
  it("lit une fiche TESA, sa remise et sa référence", () => {
    expect(tesa.parse(tesaPage({}))).toEqual([{ externalId: "30848", name: "LG Lave-vaisselle 60 cm (DB476TXS)", brand: "LG", gtin: "8806096108420", model: "DB476TXS", quantity: 1, unit: "piece", category: undefined, amount: 159900, regularAmount: null }]);
    expect(tesa.parse(tesaPage({ price: "2000.0", tracked: 2500, list: "2&nbsp;500" }))).toMatchObject([{ amount: 2000, regularAmount: 2500 }]);
    expect(() => tesa.parse(tesaPage({ price: "2000.0", tracked: 2500 }))).toThrow();
    expect(() => tesa.parse("<html></html>")).toThrow();
  });
  it("ne compare pas un appareil reconditionné ou d'exposition à un neuf, ni une pièce détachée", () => {
    expect(tesa.parse(tesaPage({ name: "[(REC)DB476TXS] LG Lave-vaisselle", price: "85900.0", list: "159&nbsp;900" }))).toMatchObject([{ name: "LG Lave-vaisselle (reconditionné, DB476TXS)", gtin: null, model: null, amount: 85900, regularAmount: null }]);
    expect(tesa.parse(tesaPage({ name: "[TQ55LS] LG TV, prix modèle d'expo" }))).toMatchObject([{ gtin: null, model: null }]);
    expect(tesa.parse(tesaPage({ category: "Services SAV" }))).toEqual([]);
    // Marque contredite par le nom, code-barres incomplet.
    expect(tesa.parse(tesaPage({ name: "[BS-100] BLUESOUND Caisson", id: "720389016158" }))).toMatchObject([{ brand: "", gtin: null }]);
  });
  it("lit une fiche Tahiti Ménager et ignore une plage de prix", () => {
    expect(menager.parse(menagerPage({}))).toMatchObject([{ externalId: "28034", name: "Lave-linge 9 kg & plus (DB-476TXS)", brand: "Fisher & Paykel", model: "DB476TXS", quantity: 1, unit: "piece", amount: 124900, category: undefined }]);
    expect(menager.parse(menagerPage({ sku: "WAN24209FR", cls: "product_cat-mobilier-metal-tahiti", stock: "OutOfStock" }))).toMatchObject([{ model: "WAN24209FR", amount: null, category: "maison" }]);
    expect(menager.parse(menagerPage({ range: true }))).toEqual([]);
  });
  it("tire une référence comparable de la mention du magasin", () => {
    expect(["FC9333/09 - FC9331", "HDPW-5618 D", "480916", "PIEDESTAL 70cm", "S5100"].map(modelOf)).toEqual(["FC933309", "HDPW5618", null, null, null]);
  });
  it("lit une fiche E'lien au poids, au volume ou à l'unité", () => {
    const stock = "<small>stock restant : 3</small>";
    const read = (...a: Parameters<typeof elienPage>) => elien.parse(elienPage(...a))[0];
    expect(read(1, "Bananes &amp; co", "1 330", "kg", stock, 4)).toEqual({ externalId: "1", name: "Bananes & co", brand: "", gtin: null, quantity: 1000, unit: "g", category: "fruits-legumes", amount: 1330, regularAmount: null });
    expect(read(2, "Kombucha 33 cl consignée", "565", "33cl", stock)).toMatchObject({ quantity: 330, unit: "ml", category: "boissons" });
    expect(read(3, "Kombucha 50cl PET", "750", "u", stock)).toMatchObject({ quantity: 500, unit: "ml" });
    expect(read(4, "Pack de 6 bières 33cl", "2730", "u", stock)).toMatchObject({ quantity: 1, unit: "piece" });
    expect(read(5, "Orange", "465", "kg", "Rupture de stock temporaire")).toMatchObject({ amount: null });
    expect(() => read(6, "Orange", "465", "kg", "")).toThrow("Stock");
    expect(() => read(7, "Orange", "465", "cagette", stock)).toThrow("Unité");
    expect(elien.parse(elienPage(8, "Séance de Qi Gong", "1000", "u", stock))).toEqual([]);
  });
  it("lit le prix sans abonnement des téléphones", () => {
    expect(phones.parse(phone("iPhone", "17", ": 149 990 F") + phone("Apple", "iPhone 17 Pro", ": A partir de 199 990 F") + phone("Apple", "Iphone 14 - Reconditionné", ": 69 990 F") + phone("Samsung", "Galaxy S26", ""))).toMatchObject([
      { name: "Apple iPhone 17", brand: "Apple", amount: 149990 }, { name: "Apple iPhone 17 Pro (capacité de base)", amount: 199990 }, { name: "Apple iPhone 14 (reconditionné)", amount: 69990 }]);
    expect(() => phones.parse("<html></html>")).toThrow();
  });
  it("compte un coffret à la pièce", () => {
    expect(packSize("Lait 1,5 L")).toEqual({ quantity: 1500, unit: "ml" });
    expect(packSize("Coffret eau de parfum 30 ml")).toEqual({ quantity: 1, unit: "piece" });
    expect(packSize("Parfum 30 ml + gel 250 ml")).toEqual({ quantity: 1, unit: "piece" });
    expect(packSize("Pinceau 102")).toEqual({ quantity: 1, unit: "piece" });
  });
});

describe("rythme demandé", () => {
  it("suit l'attente du groupe qui concerne le robot", () => {
    expect(crawlDelay("User-agent: *\nAllow: /\nCrawl-delay: 10\n", "bot")).toBe(10_000);
    expect(crawlDelay("User-agent: autre\nCrawl-delay: 10\n\nUser-agent: *\nDisallow:", "bot")).toBe(0);
  });
});

describe("collecte", () => {
  let db: Db, pages: Record<string, string | number>, visited: string[];
  const base = "https://www.adopt.pf", page = (n: number) => `${base}/product/p${n}/`;
  const fake = (async (input: string) => {
    visited.push(input);
    const body = pages[input] ?? 404;
    return typeof body === "number" ? new Response("", { status: body }) : new Response(body);
  }) as unknown as typeof fetch;
  const run = () => collectSite(db, adopt, { fetch: fake, delayMs: 0 });
  const list = (...ns: number[]) => ns.map((n) => `<loc>${page(n)}</loc>`).join("");
  const prices = async () => (await db.query("SELECT p.name, cp.amount, cp.regular_amount FROM current_prices cp JOIN products p ON p.id = cp.product_id ORDER BY p.name")).rows;
  const tomorrow = () => db.query(`UPDATE collected_pages SET checked_at = checked_at - interval '25 hours'`)
    .then(() => db.query("UPDATE current_prices SET last_verified_at = last_verified_at - interval '25 hours'"))
    .then(() => db.query("UPDATE price_observations SET observed_at = observed_at - interval '25 hours'"));

  beforeAll(async () => { db = createPool(process.env.TEST_DATABASE_URL ?? "postgres://prix:prix@localhost:5432/prix_test"); });
  afterAll(() => db.end());
  beforeEach(async () => {
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await migrate(db);
    visited = [];
    pages = {
      [`${base}/robots.txt`]: "User-agent: *\nDisallow: /product/p9/",
      [`${base}/sitemap_index.xml`]: `<loc>${base}/product-sitemap.xml</loc><loc>${base}/page-sitemap.xml</loc>`,
      [`${base}/product-sitemap.xml`]: `${list(1, 2, 9)}<loc>https://ailleurs.pf/product/p3/</loc>`,
      [page(1)]: adoptPage({ name: "Un 30 ml", sku: "3700000000011", price: "1500", list: "2000" }), [page(2)]: adoptPage({ name: "Deux 30 ml", sku: "3700000000028" }),
    };
  });

  it("enregistre les prix avec leur source et leur lien, puis se repose jusqu'au lendemain", async () => {
    expect(await run()).toMatchObject({ read: 2, prices: 2, failures: [] });
    expect(visited).not.toContain(page(9));
    expect(visited.every((u) => u.startsWith(base))).toBe(true);
    expect(await prices()).toEqual([{ name: "Deux 30 ml", amount: 2090, regular_amount: null }, { name: "Un 30 ml", amount: 1500, regular_amount: 2000 }]);
    const id = (await db.query("SELECT id FROM products WHERE name = 'Un 30 ml'")).rows[0].id;
    expect((await getProduct(db, id, null)).prices[0]).toMatchObject({ status: "verified", source: "Site adopt.pf", url: page(1) });
    visited = [];
    expect(await run()).toBeNull();
    expect(visited).toEqual([]);
  });
  it("confirme un prix inchangé sans gonfler l'historique et suit un changement", async () => {
    await run();
    await tomorrow();
    pages[page(2)] = adoptPage({ name: "Deux bis 30 ml", sku: "3700000000028", price: "2290" });
    await run();
    expect((await prices()).map((p) => p.name)).toEqual(["Deux bis 30 ml", "Un 30 ml"]);
    expect((await prices()).map((p) => p.amount)).toEqual([2290, 1500]);
    expect((await db.query("SELECT count(*)::int AS n FROM price_observations")).rows[0].n).toBe(3);
    expect((await db.query("SELECT bool_and(last_verified_at > now() - interval '1 minute') AS fresh FROM current_prices")).rows[0].fresh).toBe(true);
  });
  it("retire le prix d'un article épuisé ou disparu, sans toucher à l'historique", async () => {
    await run();
    await tomorrow();
    pages[page(1)] = adoptPage({ name: "Un 30 ml", sku: "3700000000011", stock: "OutOfStock" });
    pages[page(2)] = 404;
    expect(await run()).toMatchObject({ withdrawn: 2 });
    expect(await prices()).toEqual([]);
    expect((await db.query("SELECT count(*)::int AS n FROM price_observations")).rows[0].n).toBe(2);
  });
  it("s'arrête quand le site le demande et reprend sans relire le reste", async () => {
    pages[page(2)] = 429;
    pages[`${base}/product-sitemap.xml`] = list(1, 2, 4);
    pages[page(4)] = adoptPage({ name: "Quatre", sku: "3700000000042" });
    expect(await run()).toMatchObject({ read: 1, failures: [expect.stringContaining("429")] });
    expect(visited).not.toContain(page(4));
    pages[page(2)] = adoptPage({ name: "Deux 30 ml", sku: "3700000000028" });
    visited = [];
    expect(await run()).toMatchObject({ read: 2, failures: [] });
    expect(visited).not.toContain(page(1));
  });
  it("ne visite rien sans robots.txt lisible, ni quand la source est coupée", async () => {
    pages[`${base}/robots.txt`] = 500;
    await expect(run()).rejects.toThrow("500");
    expect(visited).toEqual([`${base}/robots.txt`]);
    await db.query("UPDATE sources SET authorized = false WHERE code = 'site-adopt'");
    visited = [];
    expect(await run()).toBeNull();
    expect(visited).toEqual([]);
  });
  it("ne redemande pas avant le lendemain une page illisible", async () => {
    pages[page(2)] = "<html></html>";
    expect(await run()).toMatchObject({ read: 1, failures: [expect.stringContaining("Fiche produit introuvable")] });
    expect(await run()).toBeNull();
  });
  it("garde les prix connus si le plan du site est presque vide", async () => {
    await run();
    await tomorrow();
    pages[`${base}/product-sitemap.xml`] = "";
    await expect(run()).rejects.toThrow("Liste des pages incomplète");
    expect(await prices()).toHaveLength(2);
  });
  it("ne soumet pas chaque jour un prix douteux déjà en attente", async () => {
    await run();
    pages[page(2)] = adoptPage({ name: "Deux 30 ml", sku: "3700000000028", price: "20900" });
    for (let day = 0; day < 2; day++) { await tomorrow(); await run(); }
    expect((await db.query("SELECT count(*)::int AS n FROM price_observations WHERE status = 'quarantined'")).rows[0].n).toBe(1);
    expect((await prices())[0]!.amount).toBe(2090);
  });
  it("réunit un même appareil vendu par deux magasins, sans mêler les noms", async () => {
    const t = "https://www.tesa.pf", m = "https://www.tahitimenager.pf";
    Object.assign(pages, {
      [`${t}/robots.txt`]: "User-agent: *", [`${t}/sitemap.xml`]: `<loc>${t}/shop</loc><loc>${t}/shop/lave-1</loc>`, [`${t}/shop/lave-1`]: tesaPage({}),
      [`${m}/robots.txt`]: "User-agent: *\nCrawl-delay: 10", [`${m}/sitemap_index.xml`]: `<loc>${m}/product-sitemap.xml</loc>`, [`${m}/product-sitemap.xml`]: `<loc>${m}/produit/lave/</loc>`,
      [`${m}/produit/lave/`]: menagerPage({ sku: "DB476TXS" }).replace("Fisher &amp;amp; Paykel", "LG"),
    });
    await db.query("UPDATE sources SET authorized = true");
    // Le magasin sans code-barres passe en premier : l'autre complète la fiche.
    for (const site of [menager, tesa, tesa, menager]) { await collectSite(db, site, { fetch: fake, delayMs: 0 }); await db.query("UPDATE collected_pages SET checked_at = checked_at - interval '5 days'"); }
    const products = (await db.query("SELECT id, name, gtin, model FROM products WHERE model IS NOT NULL")).rows;
    expect(products).toMatchObject([{ gtin: "8806096108420", model: "DB476TXS", name: "LG Lave-vaisselle 60 cm (DB476TXS)" }]);
    expect((await getProduct(db, products[0].id, null)).prices.map((p) => [p.storeName, p.amount])).toEqual([["Tahiti Ménager, boutique en ligne", 124900], ["TESA, boutique en ligne", 159900]]);
  });
  it("garde la raison d'un refus, puis l'efface quand le site répond", async () => {
    const log = { info: () => {}, error: () => {} }, signal = new AbortController().signal;
    const status = async () => (await collectStatus(db)).find((s) => s.name === "Site adopt.pf");
    const robots = pages[`${base}/robots.txt`]!;
    pages[`${base}/robots.txt`] = 403;
    await passOver(db, adopt, signal, log, { fetch: fake, delayMs: 0 });
    expect(await status()).toMatchObject({ pages: 0, prices: 0, lastError: expect.stringContaining("403") });
    pages[`${base}/robots.txt`] = robots;
    const nextDay = () => db.query("UPDATE sources SET last_pass_at = now() - interval '21 hours'");
    await nextDay();
    // Un refus, même poli, ne se retente que le lendemain.
    const map = pages[`${base}/sitemap_index.xml`]!;
    pages[`${base}/sitemap_index.xml`] = "<!doctype html><html><title>Un instant…</title></html>";
    await passOver(db, adopt, signal, log, { fetch: fake, delayMs: 0 });
    expect(await status()).toMatchObject({ lastError: expect.stringContaining("Refus du site : page web « Un instant… »") });
    pages[`${base}/sitemap_index.xml`] = map;
    visited = [];
    await passOver(db, adopt, signal, log, { fetch: fake, delayMs: 0 });
    expect(visited).toEqual([]);
    await nextDay();
    await passOver(db, adopt, signal, log, { fetch: fake, delayMs: 0 });
    expect(await status()).toMatchObject({ pages: 2, pagesRead: 2, prices: 2, lastError: null });
  });
  it("essaie une seule page d'un nouveau site, une seule fois", async () => {
    await db.query("INSERT INTO sources (code, name, kind, base_confidence, authorized) VALUES ('site-essai', 'Site essai.pf', 'store_site', 90, false)");
    const trial = { source: "site-essai", url: "https://www.elien.pf/marketplace/articlebycat/6/" };
    pages["https://www.elien.pf/robots.txt"] = "User-agent: *\nDisallow: /admin/";
    pages[trial.url] = "<html>950 XPF/150g</html>";
    for (let i = 0; i < 2; i++) await tryOut(db, trial, { fetch: fake, delayMs: 0 });
    expect(visited).toHaveLength(2);
    expect((await collectStatus(db)).find((s) => s.name === "Site essai.pf")).toMatchObject({ authorized: false, prices: 0, lastError: "Essai : 25 caractères, 1 prix visibles" });
  });
  it("suit les liens des pages de rayon, et ne réunit pas des téléphones différents d'une même page", async () => {
    const e = "https://www.elien.pf", t = "https://www.tahitiphone.pf", stock = "stock restant : 3";
    Object.assign(pages, {
      [`${e}/robots.txt`]: "User-Agent: *\nDisallow: /admin/", [`${e}/marketplace/articlebycat/4/`]: "<html><a href='/marketplace/article/1/'>A</a><a href='/admin/'>B</a><a href='http://[x'>C</a></html>",
      [`${e}/marketplace/articlebycat/5/`]: `<a href="/marketplace/article/1/">A</a><a href="/marketplace/article/2/">A</a>`, [`${e}/marketplace/articlebycat/7/`]: "",
      [`${e}/marketplace/article/1/`]: elienPage(1, "Miel", "900", "250g", stock, 34), [`${e}/marketplace/article/2/`]: elienPage(2, "Savon", "700", "u", stock, 7),
      [`${t}/robots.txt`]: "", [`${t}/?cat=1`]: phone("Samsung", "Galaxy A17", ": 24 990 F") + phone("Samsung", "Galaxy A56", ": 56 990 F"),
    });
    for (const site of [elien, phones]) expect(await collectSite(db, site, { fetch: fake, delayMs: 0 })).toMatchObject({ prices: 2, failures: [] });
    const { products } = await searchProducts(db, { grouped: true }, null);
    expect(products.map((p) => [p.name, p.category, p.prices[0]!.unitPrice, p.variants]).sort()).toEqual([
      ["Galaxy A17", 24990], ["Galaxy A56", 56990]].map(([n, a]) => [`Samsung ${n}`, "high-tech", a, null]).concat([["Miel", "epicerie-sucree", 3600, null], ["Savon", "hygiene", 700, null]] as never).sort());
  });
});
