import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MapPinned, ScanBarcode } from "lucide-react";
import { Link } from "react-router";
import { api, type ListSummary, type Product } from "../api";
import { useApp, useFormat } from "../context";
import { categoryPicture, categoryTone, Picture, productPicture, tradePicture, tradeTone } from "../pictures";
import { ProductRow } from "../ProductCard";
import { SearchBox } from "../SearchBox";
import { ErrorText, Loading } from "../ui";
import { percent, SellerRanking, useSellers } from "./Sellers";
import { popularTrades, useTrades } from "./Services";

const SMALL_PRICE = 500;

export function HomePage() {
  const { user, config, settings } = useApp();
  const f = useFormat();
  const offers = useProducts({ promoOnly: true, sort: "discount" });
  const small = useProducts({ maxPrice: SMALL_PRICE, sort: "price" });
  const aisles = config.categories.filter((c) => c.products > 0);
  const trades = popularTrades(useTrades().data?.families ?? []);
  const ranked = useSellers().data?.sellers.filter((s) => s.percent !== null) ?? [];
  const winner = ranked.length > 1 && ranked[0]!.percent! < 0 ? ranked[0]! : null;
  const lists = useQuery({ queryKey: ["lists"], queryFn: () => api<{ lists: ListSummary[] }>("/lists"), enabled: !!user });
  // La bannière annonce la plus forte promotion réelle du moment, jamais un chiffre inventé.
  const promos = offers.data?.products ?? [];
  const top = promos[0]?.prices.find((p) => p.current)?.promo?.percent;

  return (
    <>
      <h1 className="sr">Comparer les prix à {settings.area}</h1>
      <section className="hero mobile"><SearchBox /></section>
      <nav className="banners" aria-label="À la une">
        {top ? <Link className="banner sun" to="/recherche?promoOnly=true&sort=discount">
          <div><strong>Promotions jusqu'à</strong><em>−{top} %</em></div><span className="go">J'en profite</span>
          {promos.slice(0, 3).map((p) => <Picture key={p.id} name={productPicture(p.name, p.category)} size={148} />)}</Link>
          : <Link className="banner sun" to="/recherche"><div><strong>Comparez avant d'acheter</strong></div><span className="go">Parcourir</span><Picture name="shopping-cart" size={148} /></Link>}
        <Link className="banner lagoon" to="/services"><div><strong>Coiffeur, plombier, photographe…</strong>Comparez leurs tarifs</div><span className="go">Trouver un pro</span><Picture name="scissors" size={148} /><Picture name="hammer" size={72} /><Picture name="camera-with-flash" size={60} /></Link>
        <Link className="banner coral" to="/enseignes">{winner ? <div>L'enseigne la moins chère<strong>{winner.name}</strong>{percent(winner.percent!)} par rapport à la moyenne</div> : <div><strong>Quelle enseigne est la moins chère ?</strong></div>}<span className="go">Comparer</span><Picture name="trophy" size={148} /></Link>
      </nav>
      <section>
        <div className="section-head"><h2>Rayons</h2></div>
        <div className="rail aisles">{aisles.map((c) => <Link key={c.slug} className={`aisle ${categoryTone(c.slug)}`} to={`/recherche?category=${c.slug}`}><span><Picture name={categoryPicture(c.slug)} size={60} /></span>{c.name}</Link>)}</div>
      </section>
      {!!lists.data?.lists.length && (
        <section><div className="section-head"><h2>Mes listes</h2><Link to="/listes">Tout voir</Link></div>
          <div className="rail">{lists.data.lists.slice(0, 4).map((l) => (
            <Link key={l.id} className="pill" to={`/listes/${l.id}`}>{l.name}<span className="muted">{l.itemCount - l.checkedCount} à acheter</span></Link>))}
          </div>
        </section>
      )}
      <Shelf title="Promotions du moment" to="/recherche?promoOnly=true&sort=discount" query={offers} />
      <section>
        <div className="section-head"><h2>Trouver un professionnel</h2><Link to="/services">Tout voir</Link></div>
        <div className="rail">{trades.slice(0, 12).map((t) => <Link key={t.id} className={`trade-tile ${tradeTone(t.id)}`} to={`/services/${t.slug}`}>{t.name}<Picture name={tradePicture(t.icon)} size={76} /></Link>)}</div>
      </section>
      <Shelf title={`À moins de ${f.money(SMALL_PRICE)}`} to={`/recherche?maxPrice=${f.editMoney(SMALL_PRICE)}&sort=price`} query={small} />
      {ranked.length > 1 && <section className="winner">
        <header><Picture name="trophy" size={56} /><h2>Où faire ses courses moins cher ?</h2></header>
        <SellerRanking sellers={ranked.slice(0, 3)} />
        <Link className="btn primary" to="/enseignes">Comparer toutes les enseignes</Link>
      </section>}
      {aisles.slice(0, 3).map((c) => <CategoryShelf key={c.slug} slug={c.slug} name={c.name} />)}
      <nav className="menu" aria-label="Raccourcis">
        <Link to="/magasins"><MapPinned size={24} aria-hidden />Voir les magasins sur la carte<ChevronRight className="chevron" size={20} aria-hidden /></Link>
        <Link to="/produit/nouveau"><ScanBarcode size={24} aria-hidden />Ajouter un produit<ChevronRight className="chevron" size={20} aria-hidden /></Link>
      </nav>
    </>
  );
}

function useProducts(filters: Record<string, string | number | boolean>) {
  const { place } = useApp();
  return useQuery({ queryKey: ["products", "shelf", place, filters], queryFn: () => api<{ products: Product[] }>("/products", { query: { ...place, ...filters, limit: 10 } }) });
}

function CategoryShelf({ slug, name }: { slug: string; name: string }) {
  return <Shelf title={name} to={`/recherche?category=${slug}`} query={useProducts({ category: slug })} />;
}

/** Une étagère de produits qui défile. Vide, elle ne s'affiche pas. */
function Shelf({ title, to, query }: { title: string; to: string; query: ReturnType<typeof useProducts> }) {
  if (query.data && !query.data.products.length) return null;
  return (
    <section>
      <div className="section-head"><h2>{title}</h2><Link to={to}>Tout voir</Link></div>
      {query.isPending ? <Loading /> : query.error ? <ErrorText error={query.error} />
        : <div className="rail shelf">{query.data.products.map((p) => <ProductRow key={p.id} product={p} />)}</div>}
    </section>
  );
}
