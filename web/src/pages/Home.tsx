import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MapPinned, ScanBarcode } from "lucide-react";
import { Link } from "react-router";
import { api, type ListSummary, type Product } from "../api";
import { useApp } from "../context";
import { SearchBox } from "../SearchBox";
import { popularTrades, TradeIcon, useTrades } from "./Services";
import { SellerRanking, useSellers } from "./Sellers";
import { CategoryIcon, Empty, ErrorText, Loading, ProductRow } from "../ui";

export function HomePage() {
  const { user, config, place, settings } = useApp();
  const offers = useQuery({
    queryKey: ["products", "offers", place],
    queryFn: () => api<{ products: Product[] }>("/products", { query: { ...place, promoOnly: true, sort: "discount", limit: 6 } }),
  });
  const families = useTrades().data?.families ?? [];
  const sellers = useSellers();
  const ranked = sellers.data?.sellers.filter((s) => s.percent !== null) ?? [];
  const lists = useQuery({ queryKey: ["lists"], queryFn: () => api<{ lists: ListSummary[] }>("/lists"), enabled: !!user });

  return (
    <>
      <section className="hero">
        <h1>Trouvez le meilleur prix</h1>
        <SearchBox className="mobile" />
      </section>
      <section>
        <div className="section-head"><h2>Rayons</h2><Link to="/recherche">Tout voir</Link></div>
        <div className="rail aisles">{config.categories.filter((c) => c.products > 0).map((c) => <Link key={c.slug} className="aisle" to={`/recherche?category=${c.slug}`}><span><CategoryIcon slug={c.slug} size={36} /></span>{c.name}</Link>)}</div>
      </section>
      {!!lists.data?.lists.length && (
        <section><div className="section-head"><h2>Mes listes</h2><Link to="/listes">Tout voir</Link></div>
          <div className="rail">{lists.data.lists.slice(0, 4).map((l) => (
            <Link key={l.id} className="pill" to={`/listes/${l.id}`}>{l.name}<span className="muted">{l.itemCount - l.checkedCount} à acheter</span></Link>))}
          </div>
        </section>
      )}
      <section>
        <div className="section-head"><h2>Services</h2><Link to="/services">Tout voir</Link></div>
        <div className="rail aisles">{popularTrades(families).slice(0, 12).map((t) => <Link key={t.id} className="aisle" to={`/services/${t.slug}`}><span><TradeIcon icon={t.icon} size={36} /></span>{t.name}</Link>)}</div>
      </section>
      <section>
        <div className="section-head"><h2>Promotions à {settings.area}</h2><Link to="/recherche?promoOnly=true&sort=discount">Tout voir</Link></div>
        {offers.isPending ? <Loading /> : offers.error ? <ErrorText error={offers.error} />
          : offers.data.products.length ? <div className="rows">{offers.data.products.map((p) => <ProductRow key={p.id} product={p} />)}</div>
          : <Empty title="Aucune promotion en cours"><p>Les promotions signalées en magasin apparaîtront ici.</p><Link className="btn" to="/recherche">Parcourir les produits</Link></Empty>}
      </section>
      {ranked.length > 1 && <section>
        <div className="section-head"><h2>Enseignes les moins chères</h2><Link to="/enseignes">Comparer</Link></div>
        <SellerRanking sellers={ranked.slice(0, 3)} />
      </section>}
      <nav className="menu" aria-label="Raccourcis">
        <Link to="/magasins"><MapPinned size={24} aria-hidden />Voir les magasins sur la carte<ChevronRight className="chevron" size={20} aria-hidden /></Link>
        <Link to="/produit/nouveau"><ScanBarcode size={24} aria-hidden />Ajouter un produit<ChevronRight className="chevron" size={20} aria-hidden /></Link>
      </nav>
    </>
  );
}
