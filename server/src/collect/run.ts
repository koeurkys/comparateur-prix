import type { Db } from "../db.js";
import { confirmPrice, submitPrice, withdrawPrice } from "../prices/ingest.js";
import { crawlDelay, robotsRules } from "./robots.js";
import { type CollectedItem, decode, type Site, type Trial } from "./sites.js";

export const AGENT = "comparateur-prix-bot";
/** Une page est relue un peu avant l'échéance (20 heures pour un jour) : le rythme tient même si l'heure glisse. */
const staleAfter = (site: Site) => `${(site.every ?? 1) * 24 - 4} hours`;
const MAX_BYTES = 5_000_000;
const MAX_FAILURES = 5;

export interface CollectOptions { fetch?: typeof fetch; delayMs?: number; signal?: AbortSignal }
export interface CollectReport { source: string; read: number; prices: number; withdrawn: number; failures: string[] }

/** La page a répondu, mais son contenu n'est pas celui attendu : inutile de la redemander avant demain. */
class PageError extends Error {}
/** Le site refuse les robots, ou leur envoie une page de contrôle. On n'insiste pas avant le lendemain, et on ne contourne pas. */
class RefusedError extends Error { constructor(why: string) { super(`Refus du site : ${why}`); } }
const REFUSALS = [401, 403, 429, 503];
class HttpError extends Error { constructor(readonly status: number, url: string) { super(`Réponse ${status} pour ${url}`); } }
const refusal = (err: unknown) => (err instanceof HttpError && REFUSALS.includes(err.status) ? new RefusedError(err.message) : err);

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((done) => {
  if (signal?.aborted || ms <= 0) return done();
  const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); done(); };
  const timer = setTimeout(finish, ms);
  signal?.addEventListener("abort", finish);
});

/** Télécharge une page en se présentant sous notre nom, sans jamais sortir du site. */
async function read(origin: string, url: string, { signal, ...options }: CollectOptions) {
  const res = await (options.fetch ?? fetch)(url, {
    headers: { "user-agent": `${AGENT}/1.0`, accept: "text/html,application/xml,text/plain" },
    signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
  });
  // Une redirection ne doit pas faire sortir du site vérifié.
  if (res.url && new URL(res.url).origin !== origin) throw new Error(`Redirection hors du site : ${url}`);
  if (!res.ok) { await res.body?.cancel(); throw new HttpError(res.status, url); }
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of res.body ?? []) {
    if ((size += chunk.length) > MAX_BYTES) throw new Error(`Page trop lourde : ${url}`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Lit les pages d'un site qui n'ont pas été vues aujourd'hui. Rien à faire : renvoie null, sans contacter le site. */
export async function collectSite(db: Db, site: Site, options: CollectOptions = {}): Promise<CollectReport | null> {
  const { signal } = options;
  let delayMs = options.delayMs ?? 2_000;
  const stale = staleAfter(site);
  const get = (url: string) => read(site.origin, url, options);
  const allowedSource = async () => (await db.query("SELECT id FROM sources WHERE code = $1 AND authorized", [site.source])).rows[0]?.id as number | undefined;

  const sourceId = await allowedSource();
  if (!sourceId) return null;
  const store = (await db.query("SELECT id FROM stores WHERE name = $1", [site.store])).rows[0]?.id as number | undefined;
  if (!store) return null;
  const known = (await db.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE checked_at IS NULL OR checked_at < now() - interval '${stale}')::int AS due FROM collected_pages WHERE source_id = $1`, [sourceId])).rows[0];
  if (known.total && !known.due) return null;

  // Sans robots.txt lisible, on ne visite rien, sauf s'il n'existe pas.
  const robots = await get(`${site.origin}/robots.txt`).catch((err) => { if (err instanceof HttpError && [404, 410].includes(err.status)) return ""; throw refusal(err); });
  const allowed = robotsRules(robots, AGENT);
  if (options.delayMs === undefined) delayMs = Math.max(delayMs, crawlDelay(robots, AGENT));
  const canVisit = (url: string) => { const u = new URL(url); return allowed(u.pathname + u.search); };

  const locations = async (url: string) => {
    if (!canVisit(url)) throw new Error(`Interdit par robots.txt : ${url}`);
    await wait(delayMs, signal);
    const xml = await get(url).catch((err) => { throw refusal(err); });
    if (/<html[\s>]/i.test(xml)) throw new RefusedError(`page web « ${decode(/<title[^>]*>([^<]*)/i.exec(xml)?.[1] ?? "sans titre")} » à la place de ${url}`);
    return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => decode(m[1]!));
  };
  const pages = new Set<string>();
  const add = (urls: string[]) => { for (const url of urls) if (site.isProduct(url) && canVisit(url)) pages.add(url); };
  if (site.sitemap) {
    const index = await locations(site.sitemap);
    add(index);
    for (const map of index.filter((url) => site.isSitemap?.(url))) add(await locations(map));
  }
  for (const url of site.listings ?? []) {
    if (!canVisit(url)) throw new Error(`Interdit par robots.txt : ${url}`);
    await wait(delayMs, signal);
    const html = await get(url).catch((err) => { throw refusal(err); });
    add([...html.matchAll(/\bhref=["']([^"'#]+)["']/g)].map((m) => URL.parse(decode(m[1]!), url)?.href ?? ""));
  }
  add(site.pages ?? []);
  if (!pages.size || pages.size < known.total / 2) throw new Error(`Liste des pages incomplète : ${pages.size} pages, contre ${known.total} connues.`);

  const report: CollectReport = { source: site.source, read: 0, prices: 0, withdrawn: 0, failures: [] };
  const forget = async (url: string) => {
    const { rows } = await db.query("SELECT product_id FROM collected_products WHERE source_id = $1 AND page_url = $2", [sourceId, url]);
    for (const r of rows) report.withdrawn += await withdrawPrice(db, r.product_id, store, sourceId);
    await db.query("DELETE FROM collected_pages WHERE source_id = $1 AND url = $2", [sourceId, url]);
  };
  await db.query("INSERT INTO collected_pages (source_id, url) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING", [sourceId, [...pages]]);
  for (const { url } of (await db.query("SELECT url FROM collected_pages WHERE source_id = $1 AND NOT url = ANY($2)", [sourceId, [...pages]])).rows) await forget(url);

  const due = (await db.query(
    `SELECT url FROM collected_pages WHERE source_id = $1 AND (checked_at IS NULL OR checked_at < now() - interval '${stale}') ORDER BY checked_at NULLS FIRST, url`, [sourceId])).rows;
  let inARow = 0;
  for (const { url } of due) {
    await wait(delayMs, signal);
    if (signal?.aborted || !(await allowedSource())) break;
    try {
      const html = await get(url);
      let items: CollectedItem[];
      try { items = site.parse(html); } catch (err) { throw new PageError(`${err instanceof Error ? err.message : err} (${url})`); }
      const seen: number[] = [];
      for (const item of items) {
        const productId = await productFor(db, sourceId, url, item.category ?? site.category, item);
        if (!productId) continue;
        seen.push(productId);
        if (item.amount === null) { report.withdrawn += await withdrawPrice(db, productId, store, sourceId); continue; }
        const price = { productId, storeId: store, source: site.source, amount: item.amount, isPromo: item.regularAmount !== null, regularAmount: item.regularAmount, observedAt: new Date() };
        if (!(await confirmPrice(db, price)) && !(await underReview(db, sourceId, store, productId, item.amount))) await submitPrice(db, price);
        report.prices++;
      }
      // Une déclinaison qui a disparu de la page n'est plus en vente.
      const gone = (await db.query("DELETE FROM collected_products WHERE source_id = $1 AND page_url = $2 AND NOT product_id = ANY($3) RETURNING product_id", [sourceId, url, seen])).rows;
      for (const r of gone) report.withdrawn += await withdrawPrice(db, r.product_id, store, sourceId);
      await db.query("UPDATE collected_pages SET checked_at = now() WHERE source_id = $1 AND url = $2", [sourceId, url]);
      report.read++;
      inARow = 0;
    } catch (err) {
      if (signal?.aborted) break;
      if (err instanceof HttpError && [404, 410].includes(err.status)) { await forget(url); inARow = 0; continue; }
      report.failures.push(err instanceof Error ? err.message : String(err));
      if (err instanceof PageError) await db.query("UPDATE collected_pages SET checked_at = now() WHERE source_id = $1 AND url = $2", [sourceId, url]);
      // Le site refuse ou ralentit : on s'arrête, la suite attendra le prochain passage.
      if (err instanceof HttpError && REFUSALS.includes(err.status)) break;
      if (++inARow >= MAX_FAILURES) break;
    }
  }
  return report;
}

/** Un prix en attente ou refusé par l'équipe n'est pas soumis à nouveau chaque jour. */
async function underReview(db: Db, sourceId: number, storeId: number, productId: number, amount: number) {
  return !!(await db.query(
    `SELECT 1 FROM price_observations WHERE product_id = $1 AND store_id = $2 AND source_id = $3 AND amount = $4
       AND status IN ('quarantined', 'rejected') AND observed_at > now() - interval '30 days' LIMIT 1`, [productId, storeId, sourceId, amount])).rowCount;
}

/** Retrouve le produit déjà associé à cet article, sinon par code-barres ou par nom, sinon le crée. */
async function productFor(db: Db, sourceId: number, url: string, category: string, item: CollectedItem): Promise<number | null> {
  const linked = (await db.query(
    `UPDATE collected_products SET page_url = $3 WHERE source_id = $1 AND external_id = $2 RETURNING product_id`, [sourceId, item.externalId, url])).rows[0];
  if (linked) {
    // Le nom suit celui du site, sauf si un autre produit le porte déjà. Un produit ajouté par une personne, ou aussi vendu par un magasin inscrit avant, garde le sien.
    await db.query(
      `UPDATE products p SET name = $2 WHERE id = $1 AND name <> $2 AND created_by IS NULL
         AND NOT EXISTS (SELECT 1 FROM collected_products c WHERE c.product_id = p.id AND c.source_id < $3) AND NOT EXISTS (
         SELECT 1 FROM products o WHERE o.id <> p.id AND normalize_text(o.name) = normalize_text($2) AND normalize_text(o.brand) = normalize_text(p.brand) AND o.quantity = p.quantity AND o.unit = p.unit)`,
      [linked.product_id, item.name, sourceId]);
    return linked.product_id;
  }
  // Un article en rupture que l'on n'a jamais vu en vente n'apporte aucun prix.
  if (item.amount === null) return null;
  const identity = [item.name, item.brand, item.quantity, item.unit, item.gtin, item.model ?? null];
  // Même code-barres, sinon même référence de fabricant (sauf si les deux marques se contredisent), sinon même nom.
  const find = async () => (await db.query(
    `SELECT id FROM products WHERE NOT is_demo AND (gtin = $5
       OR (model = $6 AND (gtin IS NULL OR $5::text IS NULL) AND (brand = '' OR $2 = '' OR normalize_text(brand) = normalize_text($2)))
       OR (normalize_text(name) = normalize_text($1) AND normalize_text(brand) = normalize_text($2) AND quantity = $3 AND unit = $4))
     ORDER BY gtin = $5 DESC NULLS LAST, model = $6 DESC NULLS LAST, id LIMIT 1`, identity)).rows[0];
  let product = await find();
  if (!product) {
    await db.query(
      `INSERT INTO products (name, brand, category_id, quantity, unit, gtin, model)
       SELECT $1, $2, id, $3, $4, $5, $6 FROM categories WHERE slug = $7 ON CONFLICT DO NOTHING`, [...identity, category]);
    product = await find();
  } else {
    // Un second magasin complète ce que le premier n'indiquait pas.
    await db.query(
      `UPDATE products SET model = COALESCE(model, $2), gtin = COALESCE(gtin, CASE WHEN NOT EXISTS (SELECT 1 FROM products WHERE gtin = $3) THEN $3 END)
       WHERE id = $1 AND created_by IS NULL AND ((model IS NULL AND $2::text IS NOT NULL) OR (gtin IS NULL AND $3::text IS NOT NULL))`, [product.id, item.model ?? null, item.gtin]);
  }
  if (!product) return null;
  // Deux articles du même nom sur un site : le premier garde la place, sinon le prix changerait à chaque passage.
  const link = await db.query(
    "INSERT INTO collected_products (source_id, external_id, page_url, product_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [sourceId, item.externalId, url, product.id]);
  return link.rowCount ? product.id : null;
}

interface Log { info: (msg: string) => void; error: (err: unknown, msg: string) => void }

/** Un passage sur un site, avec son résultat gardé en base : les journaux de l'hébergeur ne se consultent pas partout. */
export async function passOver(db: Db, site: Site, signal: AbortSignal, log: Log, options: CollectOptions = {}) {
  const refused = await db.query("SELECT 1 FROM sources WHERE code = $1 AND last_pass_error LIKE 'Refus du site%' AND last_pass_at > now() - interval '20 hours'", [site.source]);
  if (refused.rowCount) return;
  let error: string | null = null;
  try {
    const r = await collectSite(db, site, { ...options, signal });
    if (!r || signal.aborted) return;
    log.info(`${r.source} : ${r.read} pages lues, ${r.prices} prix, ${r.withdrawn} retirés, ${r.failures.length} échecs${r.failures[0] ? ` (${r.failures[0]})` : ""}`);
    if (r.failures.length) error = `${r.failures.length} échecs, le dernier : ${r.failures.at(-1)}`;
  } catch (err) {
    if (signal.aborted) return;
    log.error(err, `Collecte interrompue : ${site.source}`);
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
    error = `${err instanceof Error ? err.message : err}${cause}`;
  }
  await db.query("UPDATE sources SET last_pass_at = now(), last_pass_error = $2 WHERE code = $1", [site.source, error?.slice(0, 500) ?? null]);
}

/** Lit une seule page d'un site que l'on n'a pas encore autorisé, pour savoir s'il accepte notre robot. */
export async function tryOut(db: Db, { source, url }: Trial, options: CollectOptions = {}) {
  const pending = await db.query("SELECT 1 FROM sources WHERE code = $1 AND NOT authorized AND last_pass_at IS NULL", [source]);
  if (!pending.rowCount) return;
  let result: string;
  try {
    const { origin, pathname, search } = new URL(url);
    const robots = await read(origin, `${origin}/robots.txt`, options).catch((err) => { if (err instanceof HttpError && [404, 410].includes(err.status)) return ""; throw refusal(err); });
    if (!robotsRules(robots, AGENT)(pathname + search)) throw new RefusedError("robots.txt");
    await wait(options.delayMs ?? Math.max(2_000, crawlDelay(robots, AGENT)), options.signal);
    const html = await read(origin, url, options).catch((err) => { throw refusal(err); });
    result = `Essai : ${html.length} caractères, ${html.match(/\d\s*(XPF|F)\b/g)?.length ?? 0} prix visibles`;
  } catch (err) {
    if (options.signal?.aborted) return;
    result = `Essai manqué : ${err instanceof Error ? err.message : err}`;
  }
  await db.query("UPDATE sources SET last_pass_at = now(), last_pass_error = $2 WHERE code = $1", [source, result.slice(0, 500)]);
}

/** Où en est la lecture de chaque site. */
export async function collectStatus(db: Db) {
  return (await db.query(
    `SELECT s.name, s.authorized, s.last_pass_at AS "lastPassAt", s.last_pass_error AS "lastError",
       count(p.url)::int AS pages, count(p.checked_at)::int AS "pagesRead", max(p.checked_at) AS "lastReadAt",
       (SELECT count(*)::int FROM current_prices c WHERE c.source_id = s.id) AS prices
     FROM sources s LEFT JOIN collected_pages p ON p.source_id = s.id WHERE s.kind = 'store_site' GROUP BY s.id ORDER BY s.id`)).rows;
}

/** Collecte tous les sites au démarrage, puis vérifie chaque heure s'il reste des pages à relire. */
export function startCollecting(db: Db, sites: Site[], trials: Trial[], log: Log) {
  const stop = new AbortController();
  // Chaque site avance à son rythme : le plus lent ne retarde pas les autres.
  const running = new Map<string, Promise<void>>();
  const pass = () => {
    for (const site of sites) {
      if (running.has(site.source)) continue;
      running.set(site.source, passOver(db, site, stop.signal, log).catch((err) => log.error(err, `État non enregistré : ${site.source}`)).finally(() => { running.delete(site.source); }));
    }
  };
  pass();
  for (const trial of trials) void tryOut(db, trial, { signal: stop.signal }).catch((err) => log.error(err, `Essai non enregistré : ${trial.source}`));
  const timer = setInterval(pass, 3_600_000);
  timer.unref();
  return async () => { clearInterval(timer); stop.abort(); await Promise.all(running.values()); };
}
