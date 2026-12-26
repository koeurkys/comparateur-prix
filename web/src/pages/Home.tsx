import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MapPinned, ScanBarcode } from "lucide-react";
import { Link } from "react-router";
import { api, type ListSummary, type Product } from "../api";
import { useApp, useFormat } from "../context";
import { photoFor } from "../photo-rules";
import { CategoryPhoto, Photo } from "../photos";
import { ProductRow } from "../ProductCard";
import { SearchBox } from "../SearchBox";
import { ErrorText, Loading } from "../ui";
import { SellerRanking, useSellers } from "./Sellers";
import { popularTrades, TradeTile, useTrades } from "./Services";

const SMALL_PRICE = 500;

export function HomePage() {
  const { user, config, settings } = useApp();
  const f = useFormat();
  const offers = useProducts({ promoOnly: true, sort: "discount" }, 60);
  const small = useProducts({ maxPrice: SMALL_PRICE, sort: "price" });
  const aisles = config.categories.filter((c) => c.products > 0);
  const trades = popularTrades(useTrades().data?.families ?? []);
  const ranked = useSellers().data?.sellers.filter((s) => s.percent !== null) ?? [];
  const lists = useQuery({ queryKey: ["lists"], queryFn: () => api<{ lists: ListSummary[] }>("/lists"), enabled: !!user });
  // Le bandeau annonce la plus forte promotion réelle du moment, jamais un chiffre inventé.
  const promos = offers.data?.products ?? [];
  const topPrice = promos[0]?.prices.find((p) => p.current), top = topPrice?.promo?.percent;

  return (
    <>
      <h1 className="sr">Comparer les prix à {settings.area}</h1>
      <section className="hero mobile"><SearchBox /></section>
      <Link className="cover" to={top ? "/recherche?promoOnly=true&sort=discount" : "/recherche"}>
        <div><h2>{top ? <>Promotions jusqu'à −{top} %</> : "Comparez avant d'acheter"}</h2>
          <p>{top ? `En ce moment chez ${topPrice?.storeName}` : `Les prix des magasins à ${settings.area}`}</p><span className="btn">{top ? "Voir les promotions" : "Voir les produits"}</span></div>
        {offers.isPending ? <i /> : <Photo name={(top && photoFor(promos[0]!)?.name) || "supermarket"} sizes="640px" />}</Link>
      <section>
        <div className="section-head"><h2>Rayons</h2></div>
        <div className="rail aisles">{aisles.map((c) => <Link key={c.slug} className="aisle" to={`/recherche?category=${c.slug}`}><span><CategoryPhoto slug={c.slug} /></span>{c.name}</Link>)}</div>
      </section>
      {!!lists.data?.lists.length && (
        <section><div className="section-head"><h2>Mes listes</h2><Link to="/listes">Tout voir</Link></div>
          <div className="rail">{lists.data.lists.slice(0, 4).map((l) => (
            <Link key={l.id} className="pill" to={`/listes/${l.id}`}>{l.name}<span className="muted">{l.itemCount - l.checkedCount} à acheter</span></Link>))}
          </div>
        </section>
      )}
      <Shelf title="Promotions du moment" to="/recherche?promoOnly=true&sort=discount" query={offers} pick={varied} />
      <section>
        <div className="section-head"><h2>Professionnels</h2><Link to="/services">Tout voir</Link></div>
        <div className="trade-grid">{trades.slice(0, 6).map((t) => <TradeTile key={t.id} trade={t} />)}</div>
      </section>
      <Shelf title={`À moins de ${f.money(SMALL_PRICE)}`} to={`/recherche?maxPrice=${f.editMoney(SMALL_PRICE)}&sort=price`} query={small} />
      {ranked.length > 1 && <section>
        <div className="section-head"><h2>Où acheter moins cher</h2><Link to="/enseignes">Comparer</Link></div>
        <SellerRanking sellers={ranked.slice(0, 3)} />
      </section>}
      {aisles.slice(0, 2).map((c) => <CategoryShelf key={c.slug} slug={c.slug} name={c.name} />)}
      <nav className="menu" aria-label="Raccourcis">
        <Link to="/magasins"><MapPinned size={24} aria-hidden />Voir les magasins sur la carte<ChevronRight className="chevron" size={20} aria-hidden /></Link>
        <Link to="/produit/nouveau"><ScanBarcode size={24} aria-hidden />Ajouter un produit<ChevronRight className="chevron" size={20} aria-hidden /></Link>
      </nav>
      <p className="muted">Certaines photos servent d'illustration et ne montrent pas le produit exact. <Link to="/photos-credits">Auteurs des photos</Link></p>
    </>
  );
}

/** Trois offres au plus par magasin, un magasin différent à chaque carte si possible, et jamais deux fois la même image. */
function varied(products: Product[]) {
  const stores = new Map<number, Product[]>(), pictures = new Set<string>();
  for (const p of products) {
    const store = p.prices.find((x) => x.current)?.storeId ?? 0;
    const picture = p.imageUrl ?? photoFor(p)?.name ?? p.category;
    const offers = stores.get(store) ?? [];
    if (offers.length >= 3 || pictures.has(picture)) continue;
    pictures.add(picture);
    stores.set(store, [...offers, p]);
  }
  return [0, 1, 2].flatMap((rank) => [...stores.values()].flatMap((offers) => offers[rank] ?? []));
}

function useProducts(filters: Record<string, string | number | boolean>, limit = 10) {
  const { place } = useApp();
  return useQuery({ queryKey: ["products", "shelf", place, filters, limit], queryFn: () => api<{ products: Product[] }>("/products", { query: { ...place, ...filters, grouped: true, limit } }) });
}

function CategoryShelf({ slug, name }: { slug: string; name: string }) {
  return <Shelf title={name} to={`/recherche?category=${slug}`} query={useProducts({ category: slug })} />;
}

/** Une étagère de produits qui défile. Vide, elle ne s'affiche pas. */
function Shelf({ title, to, query, pick = (p) => p }: { title: string; to: string; query: ReturnType<typeof useProducts>; pick?: (products: Product[]) => Product[] }) {
  if (query.data && !query.data.products.length) return null;
  return (
    <section>
      <div className="section-head"><h2>{title}</h2><Link to={to}>Tout voir</Link></div>
      {query.isPending ? <Loading /> : query.error ? <ErrorText error={query.error} />
        : <div className="rail shelf">{pick(query.data.products).slice(0, 10).map((p) => <ProductRow key={p.id} product={p} />)}</div>}
    </section>
  );
}
