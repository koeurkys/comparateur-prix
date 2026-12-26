/** Un article lu sur une page. `amount` vaut null quand il n'est pas en vente : son prix est alors retiré. */
export interface CollectedItem {
  externalId: string;
  name: string;
  brand: string;
  gtin: string | null;
  /** Référence du fabricant, sans espace ni ponctuation : elle relie un même appareil vendu par deux magasins. */
  model?: string | null;
  /** Rayon de l'article, sinon celui du site. */
  category?: string;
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
  /** Où trouver les adresses à lire : le plan du site, sinon des pages de rayon, sinon une liste fixe. */
  sitemap?: string;
  listings?: string[];
  pages?: string[];
  /** Nombre de jours entre deux lectures d'une page, un par défaut. Un prix reste « vérifié » sept jours. */
  every?: number;
  /** Adresses à lire : fiches produit, ou sous-plans du site. */
  isProduct: (url: string) => boolean;
  isSitemap?: (url: string) => boolean;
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

/** Prix et prix barré d'une fiche WooCommerce. */
function wooPrice(product: any, onSale: boolean): Pick<CollectedItem, "amount" | "regularAmount"> {
  const offers = [product.offers].flat().filter(Boolean);
  if (offers.length !== 1 || offers[0]["@type"] !== "Offer") throw new Error("Offre inattendue.");
  const prices = [offers[0].priceSpecification].flat().filter(Boolean);
  const isList = (p: any) => String(p.priceType ?? "").endsWith("ListPrice");
  const sale = prices.find((p) => !isList(p)), list = prices.find(isList);
  if (onSale && (sale?.priceCurrency !== "XPF" || sale.valueAddedTaxIncluded !== true)) throw new Error("Prix absent, ou pas en francs Pacifique TTC.");
  const amount = onSale ? wholeAmount(sale.price) : null;
  const regular = list && amount !== null ? wholeAmount(list.price) : null;
  return { amount, regularAmount: regular !== null && amount !== null && regular > amount ? regular : null };
}

function adoptItem(product: any, onSale: boolean): CollectedItem {
  const name = decode(String(product.name));
  const sku = String(product.sku ?? "");
  return {
    externalId: sku || String(product.url), name, brand: "Adopt", gtin: /^\d{13}$/.test(sku) ? sku : null, ...packSize(name), ...wooPrice(product, onSale),
  };
}

/** Un code-barres dont le dernier chiffre ne correspond pas aux autres est mal saisi. */
function validGtin(code: unknown): string | null {
  if (typeof code !== "string" || !/^(\d{8}|\d{12,14})$/.test(code)) return null;
  const sum = [...code].reverse().reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0 ? code : null;
}
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z\d]/g, "");
/** « FC9333/09 - FC9331 » donne « FC933309 ». Un numéro seul ou un mot ne suffit pas à reconnaître un appareil. */
export function modelOf(reference: string): string | null {
  const model = compact(reference.trim().split(/\s/)[0] ?? "");
  return model.length >= 6 && /[A-Z]/.test(model) && /\d/.test(model) ? model : null;
}
const REFURBISHED = /\(REC\)|reconditionn/i;
const SHOWROOM = /mod[èe]le d.expo/i;

/** Appareil neuf ou non, avec sa référence dans le nom. Seul un neuf se compare à celui d'un autre magasin. */
function appliance(name: string, reference: string, gtin: unknown): Pick<CollectedItem, "name" | "gtin" | "model" | "quantity" | "unit"> {
  const refurbished = REFURBISHED.test(`${reference} ${name}`), used = refurbished || SHOWROOM.test(name);
  const shown = reference.replace(/\(REC\)/i, "").trim();
  const details = [refurbished && !/reconditionn/i.test(name) ? "reconditionné" : "", shown && !compact(name).includes(compact(shown.split(/\s/)[0]!)) ? shown : ""].filter(Boolean);
  return {
    name: details.length ? `${name} (${details.join(", ")})` : name,
    gtin: used ? null : validGtin(gtin), model: used ? null : modelOf(shown), quantity: 1, unit: "piece",
  };
}

function parseTesa(html: string): CollectedItem[] {
  const info = /\bdata-product-tracking-info="([^"]*)"/.exec(html), id = /name="product_id" value="(\d+)"/.exec(html);
  if (!info || !id) throw new Error("Fiche produit introuvable.");
  const product = JSON.parse(decode(info[1]!));
  const shown = /itemprop="price"[^>]*>\s*([\d.]+)\s*</.exec(html);
  if (product.currency !== "XPF" || !shown) throw new Error("Prix absent, ou pas en francs Pacifique.");
  const [, reference, name] = /^\[([^\]]+)\]\s*(.+)$/.exec(decode(String(product.item_name))) ?? [];
  const category = String(product.item_category ?? "");
  // Pièces détachées, réparations et forfaits de pose ne se comparent pas à des produits.
  if (!reference || !name || /\bSAV\b/.test(category) || /^(forfait|frais|entretien|main d'œuvre|main d'oeuvre)\b/i.test(name)) return [];
  const onSale = /\bid="add_to_cart"/.test(html);
  // Odoo garde le prix barré dans la page, masqué par « d-none » quand il n'y a pas de remise.
  const list = [...html.matchAll(/<span\b[^>]*itemprop="listPrice"[^>]*>\s*<span class="oe_currency_value">([^<]*)</g)].find((m) => !/\bd-none\b/.test(m[0]));
  const price = wholeAmount(shown[1]), regular = list ? wholeAmount(decode(list[1]!).replace(/\s/g, "")) : null;
  // Les données de suivi portent le prix hors remise : il doit être le prix affiché, ou le prix barré.
  if (![price, regular].includes(Number(product.price))) throw new Error("Prix différent de celui affiché.");
  const brand = /data-attribute_name="Marque"[\s\S]{0,1500}?data-value_name="([^"]+)"/.exec(html);
  const maker = brand ? decode(brand[1]!) : "";
  return [{
    // La marque saisie est parfois celle d'un autre article : on ne la retient que si le nom la confirme.
    externalId: id[1]!, brand: maker && compact(name).includes(compact(maker)) ? maker : "", ...appliance(name, reference, product.item_id),
    category: /ustensiles|couture|h[ôo]tel/i.test(category) ? "maison" : undefined,
    // Sur un appareil reconditionné, le prix barré est celui du neuf : ce n'est pas une promotion.
    amount: onSale ? price : null, regularAmount: onSale && regular !== null && regular > price && !REFURBISHED.test(`${reference} ${name}`) ? regular : null,
  }];
}

const HOME = /product_cat-(meubles|mobilier|canapes|literie|autres|ustensiles|barbecues)/;
function parseTahitiMenager(html: string): CollectedItem[] {
  const product = jsonScripts(html, "application/ld+json").flatMap((j) => j?.["@graph"] ?? [j]).find((j) => j?.["@type"] === "Product");
  const page = /<div\b[^>]*\bid="product-(\d+)"[^>]*>/.exec(html);
  if (!product || !page) throw new Error("Fiche produit introuvable.");
  const offer = [product.offers].flat()[0];
  // Une plage de prix, selon la taille ou la couleur, ne donne pas le prix d'un article précis.
  if (offer?.["@type"] === "AggregateOffer") return [];
  if (!offer?.availability) throw new Error("Stock non indiqué.");
  // Le site encode deux fois ses textes.
  const text = (value: unknown) => decode(decode(String(value ?? "")));
  return [{
    externalId: page[1]!, brand: text(product.brand?.name), ...appliance(text(product.name), text(product.sku), product.gtin ?? product.sku),
    category: HOME.test(page[0]) ? "maison" : undefined, ...wooPrice(product, /InStock$/.test(offer.availability)),
  }];
}

/** Rayon de l'application pour chaque sous-rayon d'E'lien, d'après son numéro. */
const ELIEN_AISLES: Record<string, string> = {
  4: "fruits-legumes", 17: "fruits-legumes", 27: "cremerie", 5: "pain", 22: "epicerie-salee", 24: "epicerie-salee", 25: "epicerie-salee", 36: "epicerie-salee",
  34: "epicerie-sucree", 23: "epicerie-sucree", 21: "epicerie-sucree", 26: "boissons", 15: "boissons", 7: "hygiene", 8: "hygiene", 10: "entretien", 9: "maison", 20: "maison",
};
function parseElien(html: string): CollectedItem[] {
  const id = /add_article_to_caddie\/(\d+)\//.exec(html);
  const entry = /<h2>([^<]+)<\/h2>\s*<h4[^>]*>\s*<span[^>]*>\s*([\d\s]+?)\s*XPF\s*<\/span>\s*<small>\s*\/([^<]+)<\/small>/.exec(html);
  if (!id || !entry) throw new Error("Fiche produit introuvable.");
  const stock = /stock restant\s*:\s*(\d+)/i.exec(html);
  if (!stock && !/Rupture de stock/i.test(html)) throw new Error("Stock non indiqué.");
  const name = decode(entry[1]!), per = decode(entry[3]!);
  if (/^(séance|atelier|cours|stage|bon cadeau)\b/i.test(name)) return [];
  // Le prix vaut pour « /150g », « /kg » ou « /u » ; à l'unité, la contenance est parfois dans le nom.
  const size = per === "u" ? (/\bpack\b/i.test(name) ? { quantity: 1, unit: "piece" as const } : packSize(name)) : packSize(/^\d/.test(per) ? per : `1 ${per}`);
  if (per !== "u" && size.unit === "piece") throw new Error(`Unité inconnue : ${per}`);
  return [{
    externalId: id[1]!, name, brand: "", gtin: null, ...size, category: ELIEN_AISLES[/articlebysouscat\/(\d+)\/"[^>]*>[^<]*<\/a><\/li>\s*<li class="breadcrumb-item active"/.exec(html)?.[1] ?? ""],
    amount: Number(stock?.[1] ?? 0) > 0 ? wholeAmount(entry[2]!.replace(/\s/g, "")) : null, regularAmount: null,
  }];
}

function parseTahitiphone(html: string): CollectedItem[] {
  const blocks = html.split('<div class="tahiti-product ').slice(1);
  if (!blocks.length) throw new Error("Liste des téléphones introuvable.");
  return blocks.flatMap((block) => {
    const title = /class="product-title">([\s\S]*?)<\/div>/.exec(block);
    const text = decode(block.replace(/<[^>]*>/g, " "));
    // Le prix avec abonnement n'est pas affiché ; celui des accessoires non plus.
    const price = /Tarif sans abonnement\s*:?\s*([àa] partir de)?\s*(\d[\d ]*) F(?!\p{L})/iu.exec(text);
    if (!title || !price) return [];
    const full = decode(title[1]!.replace(/<[^>]*>/g, " ")).replace(/iphone/gi, "iPhone").replace(/\s*-\s*Reconditionné$/i, " (reconditionné)").replace(/^iPhone/, "Apple iPhone");
    return [{
      externalId: compact(full), name: price[1] ? `${full} (capacité de base)` : full, brand: /^(Apple|Samsung)\b/.exec(full)?.[1] ?? "",
      gtin: null, quantity: 1, unit: "piece" as const, amount: wholeAmount(price[2]!.replace(/ /g, "")), regularAmount: null,
    }];
  });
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
  {
    source: "site-tesa", store: "TESA, boutique en ligne", category: "high-tech", origin: "https://www.tesa.pf", sitemap: "https://www.tesa.pf/sitemap.xml", every: 2,
    isProduct: (u) => /^https:\/\/www\.tesa\.pf\/shop\/[^/?#]+-\d+$/.test(u), parse: parseTesa,
  },
  {
    // Son robots.txt demande dix secondes entre deux pages : un passage complet prend environ trois heures.
    source: "site-tahitimenager", store: "Tahiti Ménager, boutique en ligne", category: "high-tech", origin: "https://www.tahitimenager.pf", sitemap: "https://www.tahitimenager.pf/sitemap_index.xml", every: 4,
    isProduct: (u) => /^https:\/\/www\.tahitimenager\.pf\/produit\/[^/?#]+\/$/.test(u), isSitemap: (u) => /^https:\/\/www\.tahitimenager\.pf\/product-sitemap\d*\.xml$/.test(u), parse: parseTahitiMenager,
  },
  {
    source: "site-elien", store: "E'lien, boutique en ligne", category: "autres", origin: "https://www.elien.pf",
    listings: [4, 5, 7].map((n) => `https://www.elien.pf/marketplace/articlebycat/${n}/`),
    isProduct: (u) => /^https:\/\/www\.elien\.pf\/marketplace\/article\/\d+\/$/.test(u), parse: parseElien,
  },
  {
    source: "site-tahitiphone", store: "Tahitiphone", category: "high-tech", origin: "https://www.tahitiphone.pf", pages: ["https://www.tahitiphone.pf/?cat=1"],
    isProduct: (u) => u === "https://www.tahitiphone.pf/?cat=1", parse: parseTahitiphone,
  },
];

/** Sites à l'essai : une seule page lue, une seule fois, avant d'écrire leur lecture. */
export interface Trial { source: string; url: string }
export const TRIALS: Trial[] = [];
