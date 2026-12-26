/** Un article lu sur une page. `amount` vaut null quand il n'est pas en vente : son prix est alors retiré. */
export interface CollectedItem {
  externalId: string;
  name: string;
  brand: string;
  gtin: string | null;
  quantity: number;
  unit: "g" | "ml" | "piece";
  amount: number | null;
  regularAmount: number | null;
}
export interface Site {
  source: string;
  store: string;
  category: string;
  origin: string;
  sitemap: string;
  /** Adresses à lire : fiches produit, ou sous-plans du site. */
  isProduct: (url: string) => boolean;
  isSitemap: (url: string) => boolean;
  /** Lève une erreur si la page n'a pas la forme attendue : mieux vaut ne rien lire qu'un prix faux. */
  parse: (html: string) => CollectedItem[];
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
export const decode = (s: string) => s
  .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (all, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
    return code === null ? ENTITIES[name.toLowerCase()] ?? all : code <= 0x10ffff ? String.fromCodePoint(code) : all;
  })
  .replace(/\s+/g, " ").trim();

function jsonScripts(html: string, type: string): any[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => m[1]!.includes(type)).flatMap((m) => {
    try { return [JSON.parse(m[2]!)]; } catch { return []; }
  });
}
function wholeAmount(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 100_000_000) throw new Error(`Prix illisible : ${String(value)}`);
  return n;
}

/** « 30 ml » ou « 1,5 L » dans un nom. Un coffret, avec plusieurs contenances, se compte à la pièce. */
export function packSize(name: string): Pick<CollectedItem, "quantity" | "unit"> {
  const sizes = [...name.matchAll(/(\d+(?:[.,]\d+)?)\s?(ml|cl|l|g|kg)(?![\p{L}\d])/giu)];
  if (sizes.length !== 1 || /coffret|\blot\b|\+|\d\s?x\s?\d/i.test(name)) return { quantity: 1, unit: "piece" };
  const size = Number(sizes[0]![1]!.replace(",", ".")), unit = sizes[0]![2]!.toLowerCase();
  if (!size) return { quantity: 1, unit: "piece" };
  const factor = { ml: 1, cl: 10, l: 1000, g: 1, kg: 1000 }[unit]!;
  return { quantity: Math.round(size * factor * 1000) / 1000, unit: unit === "g" || unit === "kg" ? "g" : "ml" };
}

const SERVICE = /^(remplacer|reconditionner|entretien|r[ée]paration)\b/i;
/** État noté par Ecash sur ses articles d'occasion : « A+ (Comme neuf) », « B (Bon état) ». */
const GRADE = /(?<![\p{L}\d])[A-D]\+? \(([^)]*)\)/u;
const GAME = /\b(ps[345]|xbox|switch)\b/i;

function parseEcash(html: string): CollectedItem[] {
  if (!/Shopify\.currency\s*=\s*\{"active":"XPF"/.test(html)) throw new Error("La page n'est pas en francs Pacifique.");
  const product = jsonScripts(html, "application/json").find((j) => Array.isArray(j?.variants) && typeof j.title === "string" && "compare_at_price" in j);
  if (!product) throw new Error("Fiche produit introuvable.");
  const title = decode(product.title);
  // Réparations et cartes-cadeaux de la boutique ne se comparent pas à des produits.
  if (SERVICE.test(title) || /cartes?-cadeaux?/i.test(product.type ?? "")) return [];
  const description = decode(String(product.description ?? "").replace(/<[^>]*>/g, " "));
  return product.variants.map((v: any): CollectedItem => {
    const options = v.title === "Default Title" ? "" : decode(v.title).replace(/ \/ /g, ", ");
    // La boutique vend surtout de l'occasion : sans cette mention, le prix passerait pour celui d'un article neuf.
    const text = `${options} ${description}`;
    const state = GRADE.test(options) || /\bétat\b|comme neuf/i.test(options) ? "occasion" : /neuf/i.test(options) ? "" : /produit d'occasion|jeu d'occasion|reconditionné/i.test(text.replace(/’/g, "'")) ? "occasion"
      : /produit neuf/i.test(description) ? "neuf" : GAME.test(title) && !/digital|code|carte|abonnement|manette|câble|chargeur|dock/i.test(title) ? "état non précisé" : "";
    const details = [state, options.replace(GRADE, (_, s: string) => s.toLowerCase())].filter(Boolean).join(", ");
    return {
      externalId: String(v.id), name: details ? `${title} (${details})` : title, brand: "",
      gtin: /^\d{8,14}$/.test(v.barcode ?? "") ? v.barcode : null, quantity: 1, unit: "piece",
      // Shopify compte en centièmes, même pour le franc. Le prix barré est celui du neuf : ce n'est pas une promotion.
      amount: v.available ? wholeAmount(v.price / 100) : null, regularAmount: null,
    };
  });
}

function parseAdopt(html: string): CollectedItem[] {
  const entry = jsonScripts(html, "application/ld+json").flatMap((j) => j?.["@graph"] ?? [j]).find((j) => ["Product", "ProductGroup"].includes(j?.["@type"]));
  if (!entry) throw new Error("Fiche produit introuvable.");
  if (entry["@type"] === "Product") {
    const availability = [entry.offers].flat()[0]?.availability;
    if (!availability) throw new Error("Stock non indiqué.");
    return [adoptItem(entry, !/(OutOfStock|SoldOut|Discontinued)$/.test(String(availability)))];
  }
  // Un groupe réunit les teintes d'un même article, chacune avec son code-barres. Leur stock n'est que dans le formulaire d'achat, dans le même ordre.
  const shades = [entry.hasVariant].flat().filter(Boolean);
  const form = /\bdata-product_variations="([^"]*)"/.exec(html);
  const stock = form ? JSON.parse(decode(form[1]!)) : null;
  if (!Array.isArray(stock) || stock.length !== shades.length || shades.some((s, i) => (s.sku ?? "") !== (stock[i].sku ?? ""))) throw new Error("Stock des teintes introuvable.");
  return shades.map((s, i) => adoptItem(s, stock[i].is_in_stock === true));
}

function adoptItem(product: any, onSale: boolean): CollectedItem {
  const offers = [product.offers].flat().filter(Boolean);
  if (offers.length !== 1 || offers[0]["@type"] !== "Offer") throw new Error("Offre inattendue.");
  const prices = [offers[0].priceSpecification].flat().filter(Boolean);
  const isList = (p: any) => String(p.priceType ?? "").endsWith("ListPrice");
  const sale = prices.find((p) => !isList(p)), list = prices.find(isList);
  if (onSale && (sale?.priceCurrency !== "XPF" || sale.valueAddedTaxIncluded !== true)) throw new Error("Prix absent, ou pas en francs Pacifique TTC.");
  const name = decode(String(product.name));
  const amount = onSale ? wholeAmount(sale.price) : null;
  const regular = list && amount !== null ? wholeAmount(list.price) : null;
  const sku = String(product.sku ?? "");
  return {
    externalId: sku || String(product.url), name, brand: "Adopt", gtin: /^\d{13}$/.test(sku) ? sku : null, ...packSize(name),
    amount, regularAmount: regular !== null && amount !== null && regular > amount ? regular : null,
  };
}

export const SITES: Site[] = [
  {
    source: "site-ecash", store: "Ecash, boutique en ligne", category: "high-tech", origin: "https://ecash.pf", sitemap: "https://ecash.pf/sitemap.xml",
    isProduct: (u) => /^https:\/\/ecash\.pf\/products\/[^/?#]+$/.test(u), isSitemap: (u) => /^https:\/\/ecash\.pf\/sitemap_products_\d+\.xml/.test(u), parse: parseEcash,
  },
  {
    source: "site-adopt", store: "Adopt, boutique en ligne", category: "hygiene", origin: "https://www.adopt.pf", sitemap: "https://www.adopt.pf/sitemap_index.xml",
    isProduct: (u) => /^https:\/\/www\.adopt\.pf\/product\/[^/?#]+\/$/.test(u), isSitemap: (u) => /^https:\/\/www\.adopt\.pf\/product-sitemap\d*\.xml$/.test(u), parse: parseAdopt,
  },
];
