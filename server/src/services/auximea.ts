import { z } from "zod";
import type { Offer } from "./pricing.js";

/**
 * Annonces de services d'Auximea, lues en direct. Rien n'est rangé dans la base : une annonce retirée là-bas disparaît d'ici.
 * Le nom, la photo et la position de l'auteur ne sont pas repris ; on le contacte sur Auximea.
 */
export const AUXIMEA_URL = "https://auximea.com";
const FRESH_MS = 10 * 60_000, KEEP_MS = 60 * 60_000, RETRY_MS = 60_000, TIMEOUT_MS = 4_000, MAX_PAGES = 25;

/** Catégorie d'Auximea, puis métier d'ici. Une catégorie absente est reliée au métier de même adresse, s'il existe. */
const TRADES: Record<string, string> = {
  coiffure: "coiffeur", tresses: "coiffeur", "coiffure-ceremonie": "coiffeur",
  maquillage: "estheticienne", epilation: "estheticienne", "cils-sourcils": "estheticienne", "soins-visage": "estheticienne", ongles: "manucure", tatouage: "tatoueur",
  yoga: "cours-sport", natation: "cours-sport", "surf-glisse": "cours-sport", vaa: "cours-sport", "sports-combat": "cours-sport", "sports-collectifs": "cours-sport",
  "menage-regulier": "menage", "grand-nettoyage": "menage", repassage: "menage", vitres: "menage", "menage-location": "menage", "nettoyage-chantier": "menage",
  plomberie: "plombier", electricite: "electricien", peinture: "peintre", maconnerie: "macon", carrelage: "carreleur", menuiserie: "menuisier", toiture: "couvreur",
  serrurerie: "serrurier", electromenager: "reparation-electromenager", "plans-permis": "architecte",
  "mecanique-auto": "garagiste", "entretien-auto": "garagiste", "mecanique-moto": "garagiste", pneus: "garagiste", carrosserie: "carrossier", "code-route": "auto-ecole",
  jardin: "jardinier", jardinage: "jardinier", tonte: "jardinier", "taille-haies": "jardinier", elagage: "jardinier", cocotiers: "jardinier", "dechets-verts": "jardinier", paysagiste: "jardinier",
  "baby-soir": "babysitting", "baby-regulier": "babysitting", "sortie-ecole": "babysitting", "garde-nuit": "babysitting", "garde-vacances": "babysitting",
  "aide-a-la-personne": "aide-domicile", "aide-seniors": "aide-domicile", "aide-handicap": "aide-domicile", accompagnement: "aide-domicile", compagnie: "aide-domicile", "presence-nuit": "aide-domicile",
  "courses-livraisons": "livraison", "courses-alimentaires": "livraison", "livraison-colis": "livraison", "livraison-repas": "livraison", "envoi-iles": "livraison", "livraison-materiaux": "livraison",
  demenagement: "demenageur", "transport-meubles": "demenageur", "aide-porteurs": "demenageur",
  "soutien-primaire": "soutien-scolaire", "soutien-college": "soutien-scolaire", "soutien-lycee": "soutien-scolaire", "etudes-superieures": "soutien-scolaire", "langues-polynesiennes": "langues",
  "depannage-ordinateur": "depannage-informatique", "wifi-reseau": "depannage-informatique", "creation-site": "site-internet", graphisme: "graphiste",
  "promenade-chien": "garde-animaux", "visite-animaux": "garde-animaux", "education-canine": "dressage",
  "chef-domicile": "traiteur", "location-fete": "location-materiel", couture: "couturier", bijoux: "bijoutier",
  randonnee: "guide", "visite-ile": "guide", "sortie-lagon": "bateau",
  administratif: "redaction", demarches: "redaction", "cv-emploi": "redaction", secretariat: "redaction", traduction: "traducteur", gestion: "comptable",
};

/** Les autres façons de payer (à la nuit, au kilo, échange…) n'ont pas d'équivalent comparable ici : ces annonces sont laissées de côté. */
const PRICING: Record<string, Pick<Offer, "basis" | "isMinimum">> = {
  fixed: { basis: "fixed", isMinimum: false }, per_session: { basis: "fixed", isMinimum: false }, per_visit: { basis: "fixed", isMinimum: false }, starting: { basis: "fixed", isMinimum: true },
  hourly: { basis: "hour", isMinimum: false }, daily: { basis: "day", isMinimum: false }, per_km: { basis: "km", isMinimum: false }, per_m2: { basis: "m2", isMinimum: false },
  quote: { basis: "quote", isMinimum: false }, negotiable: { basis: "quote", isMinimum: false },
};

const plain = (s: string) => s.normalize("NFD").toLowerCase().replace(/[^a-z]/g, "");
const ISLANDS = new Map(Object.entries({
  Tahiti: ["Papeete", "Faa'a", "Punaauia", "Paea", "Papara", "Teva I Uta", "Taiarapu-Ouest", "Taiarapu-Est", "Hitiaa O Te Ra", "Mahina", "Arue", "Pirae"],
  Moorea: ["Moorea-Maiao"], "Bora Bora": ["Bora-Bora"], Raiatea: ["Uturoa", "Taputapuatea", "Tumaraa"], Tahaa: ["Tahaa"], Maupiti: ["Maupiti"], Huahine: ["Huahine"],
  Rangiroa: ["Rangiroa"], "Nuku Hiva": ["Nuku-Hiva"], Tubuai: ["Tubuai"],
}).flatMap(([island, communes]) => communes.map((c) => [plain(c), island] as const)));

const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), hasMore: z.boolean().default(false) });
const categoryList = page(z.object({ id: z.uuid(), slug: z.string() }));
/** Annonces que les moteurs de recherche peuvent montrer : Auximea en écarte celles des mineurs. */
const publicList = page(z.object({ id: z.uuid() }));
const listing = z.object({
  id: z.uuid(), ownerId: z.uuid(), categoryId: z.uuid(), status: z.string(), title: z.string().max(200), description: z.string().max(10_000),
  pricingMode: z.string(), priceAmount: z.number().int().positive().nullable(), currency: z.string(), city: z.string().max(200),
  durationMinutes: z.number().int().positive().nullable().default(null), updatedAt: z.iso.datetime(), expiresAt: z.iso.datetime().nullable(),
});

export interface AuximeaListing { id: number; trade: string; area: string; address: string; url: string; offer: Omit<Offer, "id" | "tradeId"> }

/** Numéro stable et négatif : il ne peut pas être celui d'une fiche d'ici. La fin de l'identifiant est aléatoire. */
const numberOf = (uuid: string) => -(parseInt(uuid.slice(-12), 16) + 1);

export class Auximea {
  #listings: AuximeaListing[] = [];
  #loadedAt = -Infinity;
  #triedAt = -Infinity;
  #loading: Promise<void> | null = null;

  /** `members` : membres d'Auximea dont on montre les annonces, ou « all ». Vide, la liaison est coupée. */
  constructor(private members: "all" | ReadonlySet<string>, private onError: (err: unknown) => void = () => {}, private get: typeof fetch = fetch, private now = Date.now) {}

  static fromEnv(value: string | undefined, onError?: (err: unknown) => void) {
    const members = (value ?? "").toLowerCase().split(",").map((m) => m.trim()).filter(Boolean);
    return new Auximea(members.includes("all") ? "all" : new Set(members), onError);
  }

  /** Une panne d'Auximea ne bloque jamais une recherche : on garde la dernière lecture une heure, puis plus rien. */
  async listings(trade: string, area?: string): Promise<AuximeaListing[]> {
    if (this.members !== "all" && !this.members.size) return [];
    const age = this.now() - this.#loadedAt;
    if (age > FRESH_MS && this.now() - this.#triedAt > RETRY_MS) {
      this.#triedAt = this.now();
      this.#loading = this.#load().catch(this.onError).finally(() => { this.#loading = null; });
    }
    if (age > KEEP_MS && this.#loading) await this.#loading;
    if (this.now() - this.#loadedAt > KEEP_MS) return [];
    return this.#listings.filter((l) => l.trade === trade && (!area || l.area === area));
  }

  async #load() {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const read = async <T extends z.ZodType>(path: string, schema: T) => {
      const res = await this.get(`${AUXIMEA_URL}/v1/${path}`, { signal, headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`Auximea a répondu ${res.status}`);
      return schema.parse(await res.json());
    };
    const [categories, visible] = await Promise.all([read("categories", categoryList), read("listings/sitemap", publicList)]);
    const slugs = new Map(categories.items.map((c) => [c.id, c.slug])), allowed = new Set(visible.items.map((l) => l.id));
    const found = new Map<string, AuximeaListing>();
    for (let n = 1, more = true; more && n <= MAX_PAGES; n++) {
      const result = await read(`listings?sort=recent&page=${n}`, page(z.unknown()));
      for (const item of result.items) {
        // Une annonce d'une forme inattendue est ignorée sans priver des autres.
        const l = listing.safeParse(item).data;
        if (l && allowed.has(l.id) && (this.members === "all" || this.members.has(l.ownerId))) {
          const converted = this.#convert(l, slugs.get(l.categoryId));
          if (converted) found.set(l.id, converted);
        }
      }
      more = result.hasMore;
    }
    this.#listings = [...found.values()];
    this.#loadedAt = this.now();
  }

  #convert(l: z.infer<typeof listing>, category: string | undefined): AuximeaListing | null {
    const pricing = PRICING[l.pricingMode], area = ISLANDS.get(plain(l.city));
    if (!category || !pricing || !area || l.status !== "published" || l.currency !== "XPF" || (l.expiresAt && Date.parse(l.expiresAt) <= this.now())) return null;
    if (pricing.basis !== "quote" && l.priceAmount === null) return null;
    return {
      id: numberOf(l.id), trade: TRADES[category] ?? category, area, address: l.city, url: `${AUXIMEA_URL}/annonces/${l.id}`,
      offer: {
        name: l.title, description: l.description, ...pricing, amount: pricing.basis === "quote" ? null : l.priceAmount,
        durationMinutes: l.durationMinutes, attributes: {}, confirmedAt: new Date(l.updatedAt),
      },
    };
  }
}
