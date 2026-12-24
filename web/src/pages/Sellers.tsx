import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { api, type Seller, type SellerComparison } from "../api";
import { useApp } from "../context";
import { CategoryPhoto } from "../photos";
import { Empty, ErrorText, Loading } from "../ui";

const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
export const percent = (value: number) => `${decimal.format(value).replace("-", "−")}\u00a0%`;
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

export function useSellers(category = "") {
  const { area } = useApp().place;
  return useQuery({ queryKey: ["products", "sellers", area, category], queryFn: () => api<SellerComparison>("/sellers", { query: { area, category } }) });
}

export function SellerRanking({ sellers, category = "" }: { sellers: Seller[]; category?: string }) {
  return (
    <ol className="offers ranking">{sellers.map((s) => <li key={s.key}>
      <div><strong>{s.name}</strong>
        <span className="muted">{s.stores > 1 && `${s.stores} magasins, `}moins cher {s.cheapest} fois sur {s.compared}</span>
        <SellerLinks seller={s} category={category} /></div>
      <div className={`offer-price${s.percent! < 0 ? " below" : ""}`}><b>{percent(s.percent!)}</b><span className="muted">/ moyenne</span></div>
    </li>)}</ol>
  );
}

function SellerLinks({ seller, category }: { seller: Seller; category: string }) {
  const query = new URLSearchParams(seller.chainId ? { chainId: String(seller.chainId) } : { storeId: String(seller.storeId) });
  if (category) query.set("category", category);
  return (
    <span className="links">
      <Link to={`/recherche?${query}`}>{seller.prices} prix</Link>
      {seller.promos > 0 && <Link to={`/recherche?${query}&promoOnly=true&sort=discount`}>{plural(seller.promos, "promotion")}</Link>}
    </span>
  );
}

export function SellersPage() {
  const { config, place } = useApp();
  const [params, setParams] = useSearchParams();
  const category = params.get("rayon") ?? "";
  const choose = (slug: string) => { setParams(slug ? { rayon: slug } : {}, { replace: true }); window.scrollTo(0, 0); };
  const all = useSellers();
  const query = useSellers(category);
  const name = (slug: string) => config.categories.find((c) => c.slug === slug)?.name ?? slug;
  if (query.isPending || all.isPending) return <Loading />;
  if (query.error || all.error) return <ErrorText error={query.error ?? all.error} />;
  const ranked = query.data.sellers.filter((s) => s.percent !== null);
  const others = query.data.sellers.filter((s) => s.percent === null && s.prices > 0);
  const best = config.categories.flatMap((c) => all.data.categories.filter((b) => b.slug === c.slug));
  return (
    <>
      <section>
        <h1>Quelle enseigne est la moins chère à {place.area} ?</h1>
        {best.length > 0 && <div className="rail" role="group" aria-label="Rayon">
          <button className="pill" aria-pressed={!category} onClick={() => choose("")}>Tous les rayons</button>
          {best.map((b) => <button key={b.slug} className="pill" aria-pressed={category === b.slug} onClick={() => choose(b.slug)}>{name(b.slug)}</button>)}
        </div>}
        {ranked.length > 1 ? <SellerRanking sellers={ranked} category={category} />
          : <Empty title="Pas encore assez de prix pour comparer"><p>Il faut des prix récents pour les mêmes produits dans plusieurs enseignes.</p><Link className="btn" to="/recherche">Voir les produits</Link></Empty>}
        {others.length > 0 && <div><p className="muted">Trop peu de prix récents en commun pour classer :</p>
          <ul>{others.map((s) => <li key={s.key} className="links"><span>{s.name}</span><SellerLinks seller={s} category={category} /></li>)}</ul></div>}
        <details className="more"><summary>Comment ce classement est-il calculé ?</summary>
          <p>Pour chaque produit vendu dans au moins deux enseignes, nous comparons le prix de l'enseigne au prix moyen, et nous comptons combien de fois elle est la moins chère. Le pourcentage est la moyenne de ces écarts : −5 % veut dire 5 % moins cher que la moyenne.
            Seuls les prix de moins de 14 jours comptent, promotions comprises. Aucune enseigne ne peut payer pour être mieux classée.</p></details>
      </section>
      {!category && best.length > 0 && <section>
        <h2>La moins chère par rayon</h2>
        <div className="menu">{best.map((b) => <button key={b.slug} onClick={() => choose(b.slug)}><span className="thumb"><CategoryPhoto slug={b.slug} size={22} /></span><span>{name(b.slug)}</span>
          <span className="value"><b>{b.name}</b><br /><span className="muted">{percent(b.percent)}</span></span><ChevronRight className="chevron" size={20} aria-hidden /></button>)}</div>
      </section>}
    </>
  );
}
