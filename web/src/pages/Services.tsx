import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Baby, BookOpen, BrickWall, BriefcaseBusiness, Calculator, Camera, Car, Check, ChefHat, ChevronRight, Droplets, Dumbbell, Flower2, Gem, Globe, GraduationCap, Hammer, HeartHandshake,
  KeyRound, Languages, Laptop, Map as MapIcon, Music, PaintRoller, PartyPopper, PawPrint, Plus, Ruler, Sailboat, Scissors, Search, SlidersHorizontal, Smartphone, Snowflake, Sparkles, SprayCan,
  TreePalm, TreeDeciduous, Truck, Waves, Wrench, Zap,
} from "lucide-react";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type Basis, type Offer, type ProviderResult, type Trade, type TradeFamily, type TradeResults } from "../api";
import { ago, useApp, useFormat } from "../context";
import { Picture, tradePicture, tradeTone } from "../pictures";
import { Dialog, Empty, ErrorText, Loading } from "../ui";

const ICONS: Record<string, typeof Check> = {
  baby: Baby, boat: Sailboat, book: BookOpen, brick: BrickWall, briefcase: BriefcaseBusiness, calculator: Calculator, camera: Camera, car: Car, chef: ChefHat, droplet: Droplets, dumbbell: Dumbbell,
  flower: Flower2, gem: Gem, globe: Globe, graduation: GraduationCap, hammer: Hammer, heart: HeartHandshake, key: KeyRound, languages: Languages, laptop: Laptop, map: MapIcon, music: Music,
  paint: PaintRoller, palm: TreePalm, party: PartyPopper, paw: PawPrint, phone: Smartphone, ruler: Ruler, scissors: Scissors, snowflake: Snowflake, sparkles: Sparkles, spray: SprayCan,
  tree: TreeDeciduous, truck: Truck, waves: Waves, wrench: Wrench, zap: Zap,
};
export function TradeIcon({ icon, size = 24 }: { icon: string | null; size?: number }) {
  const Icon = ICONS[icon ?? ""] ?? BriefcaseBusiness;
  return <Icon size={size} aria-hidden />;
}

export const BASIS: Record<Basis, { label: string; suffix: string }> = {
  fixed: { label: "Forfait", suffix: "" }, hour: { label: "À l'heure", suffix: "/ heure" }, day: { label: "À la journée", suffix: "/ jour" },
  km: { label: "Au kilomètre", suffix: "/ km" }, m2: { label: "Au m²", suffix: "/ m²" }, quote: { label: "Sur devis", suffix: "" },
};
export const formatDuration = (minutes: number) => minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, "0")}` : ""}`;

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export function useTrades() {
  const { area } = useApp().place;
  return useQuery({ queryKey: ["trades", area], queryFn: () => api<{ families: TradeFamily[] }>("/trades", { query: { area } }), staleTime: 60_000, placeholderData: keepPreviousData });
}
export function findTrades(families: TradeFamily[], q: string) {
  const text = plain(q);
  return text.length < 3 ? [] : families.flatMap((f) => f.trades).filter((t) => plain(`${t.name} ${t.familyName}`).includes(text));
}
/** Les métiers où l'on peut déjà comparer viennent d'abord. */
export const popularTrades = (families: TradeFamily[]) => families.flatMap((f) => f.trades).sort((a, b) => (b.priced ?? 0) - (a.priced ?? 0) || (b.providers ?? 0) - (a.providers ?? 0));

export function ServicePrice({ price, outdated }: { price: ProviderResult["price"]; outdated?: boolean }) {
  const f = useFormat();
  if (!price) return <span className="price"><b>Sur devis</b></span>;
  const amount = <>{f.money(price.amount)} {BASIS[price.basis].suffix && <small>{BASIS[price.basis].suffix}</small>}</>;
  return outdated ? <span className="price old">Ancien tarif : {amount}</span>
    : <span className="price"><span>{price.minimum && <small>À partir de </small>}<b>{f.money(price.amount)}</b> {BASIS[price.basis].suffix && <small>{BASIS[price.basis].suffix}</small>}</span></span>;
}

/** La couleur suit la famille de métiers, pour s'y retrouver d'un écran à l'autre. */
export const TradeTile = ({ trade }: { trade: Trade }) => (
  <Link className={`trade-tile ${tradeTone(trade.familyId ?? trade.id)}`} to={`/services/${trade.slug}`}>{trade.name}
    {!!trade.providers && <small>{trade.providers} pro{trade.providers > 1 ? "s" : ""}</small>}<Picture name={tradePicture(trade.icon)} size={76} /></Link>
);

export function ServicesPage() {
  const [q, setQ] = useState("");
  const query = useTrades();
  if (query.isPending) return <Loading />;
  if (query.error) return <ErrorText error={query.error} />;
  const text = plain(q);
  const families = query.data.families
    .map((f) => ({ ...f, trades: f.trades.filter((t) => !text || plain(`${t.name} ${f.name}`).includes(text)) })).filter((f) => f.trades.length);
  return (
    <>
      <section>
        <h1>Trouvez un professionnel</h1>
        <div className="search" role="search"><Search size={22} aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Coiffeur, plombier, photographe…" aria-label="Métier" /></div>
      </section>
      {families.map((f) => <section key={f.id}><h2>{f.name}</h2>
        <div className="trade-grid">{f.trades.map((t) => <TradeTile key={t.id} trade={t} />)}</div></section>)}
      {!families.length && <Empty title="Aucun métier trouvé"><p>Vérifiez l'orthographe. Les professionnels peuvent ajouter leur métier depuis leur fiche.</p></Empty>}
      <nav className="menu" aria-label="Professionnels"><Link to="/ma-fiche"><BriefcaseBusiness size={24} aria-hidden />Vous êtes professionnel ? Présentez vos tarifs<ChevronRight className="chevron" size={20} aria-hidden /></Link></nav>
    </>
  );
}

/** Tous les filtres sont dans l'adresse ; un critère y figure sous la forme c12=Femme. */
function useTradeResults() {
  const slug = useParams().slug!;
  const { place } = useApp();
  const f = useFormat();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const criteria = Object.fromEntries([...params].filter(([k, v]) => /^c\d+$/.test(k) && v).map(([k, v]) => [k.slice(1), v]));
  const maxPrice = f.parseMoney(get("maxPrice"));
  const filters = { area: place.area, q: get("q"), basis: get("basis"), maxPrice: maxPrice && maxPrice > 0 ? maxPrice : "", sort: get("sort"), criteria: Object.keys(criteria).length ? JSON.stringify(criteria) : "" };
  const query = useQuery({ queryKey: ["trade", slug, filters], queryFn: () => api<TradeResults>(`/trades/${slug}`, { query: filters }), placeholderData: keepPreviousData });
  return { slug, params, setParams, get, query, place, criteria };
}

interface Directory { total: number; providers: { id: number; name: string; address: string }[] }
function useDirectory(slug: string, area: string) {
  const [q, setQ] = useState("");
  const query = useInfiniteQuery({
    queryKey: ["directory", slug, area, q], placeholderData: keepPreviousData, initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Directory>(`/trades/${slug}/directory`, { query: { area, q, offset: pageParam } }),
    getNextPageParam: (last, pages) => { const loaded = pages.reduce((n, p) => n + p.providers.length, 0); return loaded < last.total ? loaded : undefined; },
  });
  const providers = query.data?.pages.flatMap((p) => p.providers) ?? [];
  return { q, setQ, query, providers, total: query.data?.pages[0]?.total ?? 0, shown: !!q || providers.length > 0 };
}

export function TradePage() {
  const { slug, params, setParams, get, query, place, criteria } = useTradeResults();
  const f = useFormat();
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const set = (key: string, value: string) => setParams((old) => {
    const next = new URLSearchParams(old);
    value ? next.set(key, value) : next.delete(key);
    return next;
  }, { replace: true });
  const directory = useDirectory(slug, place.area);
  if (query.isPending || directory.query.isPending) return <Loading />;
  if (query.error) return <Empty title="Métier indisponible"><p>{query.error.message}</p><Link className="btn" to="/services">Voir tous les métiers</Link></Empty>;
  const { trade, providers, total, bases } = query.data;
  const active = [...params].filter(([k, v]) => k !== "sort" && v).length;
  const hidden = ["q", "maxPrice", "basis"].filter((k) => get(k)).length;
  const toggle = (id: number) => setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : p.length < 4 ? [...p, id] : p);
  const shown = picked.filter((id) => providers.some((p) => p.id === id));
  const compare = new URLSearchParams(params);
  compare.set("ids", shown.join());
  return (
    <>
      <h1>{trade.name} à {place.area}</h1>
      {total > 0 && <div className="rail filter-bar" role="group" aria-label="Filtres">
        <button className={`pill${hidden ? " on" : ""}`} onClick={() => setMore(true)}><SlidersHorizontal size={18} aria-hidden />Filtres{hidden > 0 && ` (${hidden})`}</button>
        <select className={`pill${get("sort") ? " on" : ""}`} aria-label="Trier" value={get("sort")} onChange={(e) => set("sort", e.target.value)}><option value="">Par prix</option><option value="recent">Par mise à jour</option></select>
        {query.data.criteria.map((c) => c.kind === "yes_no"
          ? <button key={c.id} className="pill" aria-pressed={!!criteria[c.id]} onClick={() => set(`c${c.id}`, criteria[c.id] ? "" : "true")}>{c.name}</button>
          : <select key={c.id} className={`pill${criteria[c.id] ? " on" : ""}`} aria-label={c.name} value={criteria[c.id] ?? ""} onChange={(e) => set(`c${c.id}`, e.target.value)}>
              <option value="">{c.name}</option>{c.options.map((o) => <option key={o}>{o}</option>)}</select>)}
      </div>}
      {more && <Dialog title="Filtres" onClose={() => setMore(false)}><div className="form">
        <label>Formule<input value={get("q")} onChange={(e) => set("q", e.target.value)} placeholder="Coupe, vidange, dépannage…" /></label>
        <label>Tarif<select value={get("basis")} onChange={(e) => set("basis", e.target.value)}><option value="">Tous</option>{bases.map((b) => <option key={b} value={b}>{BASIS[b].label}</option>)}</select></label>
        <label>Prix maximum ({f.currencyLabel})<input inputMode="decimal" value={get("maxPrice")} onChange={(e) => set("maxPrice", e.target.value)} /></label>
        <button className="btn primary" onClick={() => setMore(false)}>Voir {providers.length} professionnel{providers.length > 1 ? "s" : ""}</button></div></Dialog>}
      <section aria-live="polite">
        {total > 0 && <div className="result-head"><b>{providers.length} professionnel{providers.length > 1 ? "s" : ""}</b>
          {active > 0 && <button className="btn small" onClick={() => setParams({}, { replace: true })}>Effacer les filtres</button>}</div>}
        {!providers.length ? total ? <Empty title="Aucune formule ne correspond"><p>Essayez avec moins de filtres.</p></Empty>
          : !directory.shown && <Empty title="Pas encore de professionnel ici"><p>Vous exercez ce métier ? Présentez vos tarifs.</p><Link className="btn primary" to="/ma-fiche">Créer ma fiche</Link></Empty>
          : <div className="rows" data-stale={query.isPlaceholderData || undefined}>{providers.map((p) => <ProviderCard key={p.id} provider={p} trade={trade} picked={picked.includes(p.id)} onPick={() => toggle(p.id)} />)}</div>}
      </section>
      {directory.shown && <section>
        <div><h2>{total ? "Autres professionnels" : "Professionnels"}</h2><p className="muted">Leurs tarifs ne sont pas encore connus.</p></div>
        <div className="search" role="search"><Search size={22} aria-hidden /><input type="search" value={directory.q} onChange={(e) => directory.setQ(e.target.value)} placeholder="Nom ou commune" aria-label="Nom ou commune" /></div>
        {directory.providers.length ? <div className="menu">{directory.providers.map((p) => <Link key={p.id} to={`/pro/${p.id}`}><span><b>{p.name}</b>{p.address && <><br /><span className="muted">{p.address}</span></>}</span><ChevronRight className="chevron" size={20} aria-hidden /></Link>)}</div>
          : <p className="muted">Aucun professionnel ne correspond.</p>}
        {directory.query.hasNextPage && <button className="btn" disabled={directory.query.isFetching} onClick={() => directory.query.fetchNextPage()}>Voir plus ({directory.total - directory.providers.length} autres)</button>}
        <ErrorText error={directory.query.error} />
        <p className="muted">Source : <a href="https://www.data.gouv.fr/datasets/repertoire-des-entreprises">Répertoire des entreprises, ISPF</a>, licence ODbL.</p>
      </section>}
      {shown.length > 0 && <div className="compare-bar"><button className="btn" onClick={() => setPicked([])}>Annuler</button>
        {shown.length > 1 ? <Link className="btn primary" to={`/services/${slug}/comparer?${compare}`}>Comparer ({shown.length})</Link> : <button className="btn primary" disabled>Choisissez-en un autre</button>}</div>}
    </>
  );
}

function ProviderCard({ provider: p, trade, picked, onPick }: { provider: ProviderResult; trade: Trade; picked: boolean; onPick: () => void }) {
  return (
    <div className="product-card provider-card">
      <Link to={`/pro/${p.id}`} className="product-row">
        <div className={`product-image ${p.photoId ? "" : tradeTone(trade.familyId ?? trade.id)}`}>{p.photoId ? <img src={`/api/photos/${p.photoId}`} alt="" loading="lazy" /> : <Picture name={tradePicture(trade.icon)} size={112} />}</div>
        <div className="card-text"><ServicePrice price={p.price} outdated={p.tier === "outdated"} />
        <strong>{p.name}</strong>
        <span className="muted">{p.matching} formule{p.matching > 1 ? "s" : ""}{p.address && `, ${p.address}`}</span>
        <span className="muted">Mis à jour {ago(p.confirmedAt)}</span></div>
      </Link>
      <button className="pick" aria-pressed={picked} aria-label={`Comparer ${p.name}`} title="Comparer" onClick={onPick}><span>{picked ? <Check size={20} /> : <Plus size={20} />}</span></button>
    </div>
  );
}

/** Les réponses d'un professionnel à un critère, réunies sur ses formules retenues. */
function answers(offers: Offer[], id: number) {
  const values = offers.map((o) => o.attributes[id]);
  return values.includes(true) ? "Oui" : [...new Set(values.flatMap((v) => Array.isArray(v) ? v : []))].join(", ");
}

export function ComparePage() {
  const { slug, params, query, get } = useTradeResults();
  const f = useFormat();
  if (query.isPending) return <Loading />;
  if (query.error) return <ErrorText error={query.error} />;
  const ids = get("ids").split(",").map(Number);
  const providers = query.data.providers.filter((p) => ids.includes(p.id));
  const comparable = providers.filter((p) => p.tier === "comparable");
  const lowest = comparable.length > 1 ? Math.min(...comparable.map((p) => p.price!.amount)) : null;
  const back = new URLSearchParams(params);
  back.delete("ids");
  const criteria = query.data.criteria.filter((c) => providers.some((p) => answers(p.offers, c.id)));
  return (
    <>
      <div className="section-head"><h1>Comparer</h1><Link to={`/services/${slug}?${back}`}>Retour aux résultats</Link></div>
      {!providers.length ? <Empty title="Rien à comparer"><Link className="btn" to={`/services/${slug}`}>Choisir des professionnels</Link></Empty> : <div className="scroll"><table className="compare" style={{ "--columns": providers.length } as React.CSSProperties}>
        <thead><tr><th><span className="sr">Critère</span></th>{providers.map((p) => <th key={p.id}><Link to={`/pro/${p.id}`}>{p.name}</Link></th>)}</tr></thead>
        <tbody>
          <tr><th>Prix</th>{providers.map((p) => <td key={p.id} className={lowest !== null && p.tier === "comparable" && p.price!.amount === lowest ? "best-price" : ""}><ServicePrice price={p.price} outdated={p.tier === "outdated"} /></td>)}</tr>
          <tr><th>Lieu</th>{providers.map((p) => <td key={p.id}>{p.address || p.area}</td>)}</tr>
          {criteria.map((c) => <tr key={c.id}><th>{c.name}</th>{providers.map((p) => <td key={p.id}>{answers(p.offers, c.id) || <span className="muted">Non précisé</span>}</td>)}</tr>)}
          <tr><th>Formules</th>{providers.map((p) => <td key={p.id}>{p.offers.map((o) => <p key={o.id}>{o.name}<br /><span className="muted">{o.amount === null ? "Sur devis" : `${o.isMinimum ? "Dès " : ""}${f.money(o.amount)}${BASIS[o.basis].suffix && ` ${BASIS[o.basis].suffix}`}`}{o.durationMinutes && `, ${formatDuration(o.durationMinutes)}`}</span></p>)}</td>)}</tr>
          <tr><th>Mis à jour</th>{providers.map((p) => <td key={p.id}>{ago(p.confirmedAt)}</td>)}</tr>
        </tbody></table></div>}
      {new Set(providers.flatMap((p) => p.price ? [p.price.basis] : [])).size > 1 && <p className="muted">Ces tarifs n'ont pas tous la même base : un prix à l'heure ne se compare pas directement à un forfait.</p>}
    </>
  );
}
