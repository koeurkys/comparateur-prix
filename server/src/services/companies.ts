import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { type Db, transaction } from "../db.js";

/** Export quotidien du Répertoire des entreprises de l'ISPF (licence ODbL). Cette adresse mène toujours au dernier fichier. */
const EXPORT_URL = "https://www.data.gouv.fr/api/1/datasets/r/34184a7f-a4bf-4cf3-ac36-531388f3a6cb";
const REFRESH_DAYS = 7;
const SOLE_TRADER = "190";

export interface Company { ref: string; name: string; area: string; town: string; activities: string[] }

const TAHITI = "Tahiti";
/** Île d'une commune, d'après les premiers chiffres de son code. Aux Tuamotu, la commune associée porte le nom de son atoll. */
const ISLANDS: Record<string, string> = {
  12: TAHITI, 15: TAHITI, 22: TAHITI, 25: TAHITI, 33: TAHITI, 34: TAHITI, 35: TAHITI, 36: TAHITI, 38: TAHITI, 47: TAHITI, 48: TAHITI, 52: TAHITI,
  14: "Bora Bora", 18: "Fatu Hiva", 23: "Hiva Oa", 24: "Huahine", 29: "Moorea", 31: "Nuku Hiva", 39: "Raivavae", 43: "Rimatara", 44: "Rurutu", 45: "Tahaa",
  50: "Raiatea", 53: "Tubuai", 54: "Raiatea", 57: "Ua Pou", 58: "Raiatea", 12001: "Tetiaroa", 19000: "Mangareva", 29300: "Maiao",
};
export function islandOf(code: string, town: string): string | null {
  if (code.startsWith("99") || !town) return null;
  return ISLANDS[code] ?? ISLANDS[code.slice(0, 2)] ?? (code ? town : town === "Mahina" ? TAHITI : null);
}

const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length > 1);
const TRADE_WORD = /COIFF|BARB|HAIR|BEAUT|SPA\b|NAIL|MASSAGE|SERVICE|ENTREPRISE|\bENT\b|CONSTRUCT|\bBAT|PLOMB|ELEC|PEINT|MENUIS|CARREL|CLIM|FROID|JARDIN|ESPACE|NETTOY|GARAGE|AUTO|MECA|LOCATION|RENT|TAXI|TRANSPORT|PHOTO|STUDIO|ATELIER|TRAITEUR|FLEUR|ECOLE|SCHOOL|COURS|TOUR|EXCURSION|DESIGN|INFORMATI|DEPANN|CREATION|BOUTIQUE|BIJOU|TAHITI|MULTI/;
/** Le nom d'une personne n'est pas repris : une fiche n'existe que si l'entreprise a un nom commercial. */
export function tradeName(legalForm: string, owner: string, sign: string): string | null {
  if (legalForm !== SOLE_TRADER) return sign || owner || null;
  const person = new Set(words(owner)), own = words(sign), rest = own.filter((w) => !person.has(w));
  if (!rest.length) return null;
  return rest.length === own.length || TRADE_WORD.test(rest.join(" ")) ? sign : null;
}

const SMALL = new Set(["le", "la", "les", "de", "du", "des", "et", "en", "au", "aux", "by", "of", "the", "and"]);
/** « LM COIFFURE DU LAGON » devient « LM Coiffure du Lagon ». Les sigles restent en capitales. */
export const readable = (name: string) => name.replace(/\s+/g, " ").trim().split(" ").map((w, i) => {
  if (!/[AEIOUYÀ-Ü]/i.test(w) || /[\d.&]/.test(w)) return w;
  const low = w.toLowerCase();
  return i && SMALL.has(low) ? low : low.replace(/(^|[-'/(])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase()).replace(/'(S|T)$/, (s) => s.toLowerCase());
}).join(" ").replace(/ ([DL]')/g, (s) => s.toLowerCase());

/** Une ligne CSV à point-virgule, avec guillemets éventuels. */
export function splitLine(line: string): string[] {
  if (!line.includes('"')) return line.split(";");
  const cells: string[] = [];
  let cell = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (line[i] === ";" && !quoted) { cells.push(cell); cell = ""; }
    else cell += line[i];
  }
  return [...cells, cell];
}

const day = (d: string) => d.split("/").reverse().join("");
const open = (closed: string, reopened: string) => !closed || (!!reopened && day(reopened) >= day(closed));

/** Établissements en activité, qui ont un nom commercial et une activité connue de l'application. */
export async function* readCompanies(lines: AsyncIterable<string>, activities: Set<string>): AsyncGenerator<Company> {
  let header: string[] | null = null;
  for await (const line of lines) {
    const cells = splitLine(line);
    if (!header) {
      header = cells.map((c) => c.replace("\ufeff", "").trim());
      for (const name of ["NumtahETA", "Nom_ENT", "Nom_ETAB", "NAF2008_ETAB", "Com_ETAB", "Rad_ENT", "Rad_ETAB"])
        if (!header.includes(name)) throw new Error(`Le format du répertoire des entreprises a changé : colonne ${name} absente.`);
      continue;
    }
    const get = (name: string) => cells[header!.indexOf(name)]?.trim() ?? "";
    const codes = [...new Set(["", "_1", "_2", "_3", "_4", "_5"].map((s) => get(`NAF2008_ETAB${s}`)))].filter((c) => activities.has(c));
    if (!codes.length || !open(get("Rad_ENT"), get("Reins_ENT")) || !open(get("Rad_ETAB"), get("Reins_ETAB"))) continue;
    const name = tradeName(get("code_Fjur"), get("Nom_ENT"), get("Nom_ETAB")), town = get("Com_ETAB_libelle"), area = islandOf(get("Com_ETAB"), town);
    if (name && area && get("NumtahETA")) yield { ref: get("NumtahETA"), name: readable(name).slice(0, 120), area, town, activities: codes };
  }
}

/** Met l'annuaire à jour : ajoute, corrige et retire. Une fiche masquée le reste. */
export async function saveCompanies(db: Db, companies: Company[]): Promise<number> {
  const unique = [...new Map(companies.map((c) => [c.ref, c])).values()];
  return transaction(db, async (tx) => {
    const source = (await tx.query("SELECT id FROM sources WHERE code = 'rte-ispf' AND authorized FOR UPDATE")).rows[0];
    if (!source) return 0;
    const known = (await tx.query("SELECT count(*) AS n FROM providers WHERE source_id = $1", [source.id])).rows[0].n as number;
    // Un fichier tronqué ne doit pas vider l'annuaire.
    if (!unique.length || unique.length < known / 2) throw new Error(`Répertoire incomplet : ${unique.length} entreprises lues, ${known} connues.`);
    // Pas d'adresse précise : pour un indépendant, c'est souvent son domicile.
    await tx.query(
      `INSERT INTO providers (source_id, external_ref, name, area, address)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[])
       ON CONFLICT (source_id, external_ref) DO UPDATE SET name = excluded.name, area = excluded.area, address = excluded.address
       WHERE (providers.name, providers.area, providers.address) IS DISTINCT FROM (excluded.name, excluded.area, excluded.address)`,
      [source.id, unique.map((c) => c.ref), unique.map((c) => c.name), unique.map((c) => c.area), unique.map((c) => (c.town === c.area ? "" : c.town))]);
    await tx.query("DELETE FROM providers WHERE source_id = $1 AND external_ref <> ALL($2)", [source.id, unique.map((c) => c.ref)]);
    const links = unique.flatMap((c) => c.activities.map((naf) => [c.ref, naf] as const));
    await tx.query("DELETE FROM provider_trades WHERE provider_id IN (SELECT id FROM providers WHERE source_id = $1)", [source.id]);
    await tx.query(
      `INSERT INTO provider_trades (provider_id, trade_id)
       SELECT DISTINCT p.id, a.trade_id FROM unnest($2::text[], $3::text[]) AS l (ref, naf)
       JOIN providers p ON p.source_id = $1 AND p.external_ref = l.ref JOIN trade_activities a ON a.naf = l.naf`,
      [source.id, links.map((l) => l[0]), links.map((l) => l[1])]);
    await tx.query("UPDATE sources SET imported_at = now() WHERE id = $1", [source.id]);
    return unique.length;
  });
}

/** Télécharge le répertoire s'il a plus d'une semaine. Renvoie le nombre d'entreprises, ou null s'il est à jour. */
export async function refreshCompanies(db: Db): Promise<number | null> {
  const due = await db.query("SELECT 1 FROM sources WHERE code = 'rte-ispf' AND authorized AND (imported_at IS NULL OR imported_at < now() - $1 * interval '1 day')", [REFRESH_DAYS]);
  if (!due.rowCount) return null;
  const activities = new Set((await db.query<{ naf: string }>("SELECT naf FROM trade_activities")).rows.map((r) => r.naf));
  const res = await fetch(EXPORT_URL, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok || !res.body) throw new Error(`Répertoire des entreprises indisponible (${res.status}).`);
  const companies: Company[] = [];
  for await (const c of readCompanies(createInterface({ input: Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), crlfDelay: Infinity }), activities)) companies.push(c);
  return saveCompanies(db, companies);
}
