import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, type Product, type Store } from "../api";
import { useApp, useFormat } from "../context";
import { ProductRow } from "../ProductCard";
import { SearchBox } from "../SearchBox";
import { findTrades, TradeIcon, useTrades } from "./Services";
import { Dialog, Empty, ErrorText, Loading } from "../ui";

const PAGE = 20;

export function SearchPage() {
  const { place, config, position, locate } = useApp();
  const f = useFormat();
  // Tous les filtres sont dans l'adresse : une recherche se partage et survit au bouton Retour.
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const set = (patch: Record<string, string>) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (!("page" in patch)) next.delete("page");
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    return next;
  }, { replace: true });

  const q = get("q");
  const page = Math.max(1, Number(get("page")) || 1);
  const maxPrice = f.parseMoney(get("maxPrice"));
  const query = {
    ...place, q, category: get("category"), brand: get("brand"), storeId: get("storeId"), chainId: get("chainId"), maxPrice: maxPrice && maxPrice > 0 ? maxPrice : undefined,
    maxDistanceKm: position ? get("distance") : "", promoOnly: get("promoOnly"), sort: get("sort"), grouped: true, limit: PAGE, offset: (page - 1) * PAGE,
  };
  const results = useQuery({
    queryKey: ["products", query], placeholderData: keepPreviousData,
    queryFn: () => api<{ total: number; products: Product[] }>("/products", { query }),
  });
  const stores = useQuery({ queryKey: ["stores", { area: place.area }], queryFn: () => api<{ stores: Store[] }>("/stores", { query: { area: place.area } }) });
  const [more, setMore] = useState(false);
  const [geoError, setGeoError] = useState<Error | null>(null);
  const active = ["category", "brand", "storeId", "chainId", "maxPrice", "distance", "promoOnly"].filter((k) => get(k)).length;
  const hidden = ["brand", "maxPrice", "distance"].filter((k) => get(k)).length;
  const trades = findTrades(useTrades().data?.families ?? [], q).slice(0, 6);
  const chains = [...new Map((stores.data?.stores ?? []).filter((s) => s.chainId).map((s) => [s.chainId!, s.chain!]))];
  const pill = (k: string) => `pill${get(k) ? " on" : ""}`;

  return (
    <>
      <h1 className="sr">Recherche de produits</h1>
      <SearchBox className="mobile" />
      {trades.length > 0 && <div className="rail filter-bar">{trades.map((t) => <Link key={t.id} className="pill" to={`/services/${t.slug}`}><TradeIcon icon={t.icon} size={18} />{t.name}</Link>)}</div>}
      <div className="rail filter-bar" role="group" aria-label="Filtres">
        <button className={`pill${hidden ? " on" : ""}`} onClick={() => setMore(true)}><SlidersHorizontal size={18} aria-hidden />Filtres{hidden > 0 && ` (${hidden})`}</button>
        <select className={pill("sort")} aria-label="Trier" value={get("sort")} onChange={(e) => set({ sort: e.target.value })}>
          <option value="">Par pertinence</option><option value="price">Par prix</option><option value="unit_price">Par prix au kilo ou au litre</option><option value="discount">Par promotion</option></select>
        <button className="pill" aria-pressed={get("promoOnly") === "true"} onClick={() => set({ promoOnly: get("promoOnly") ? "" : "true" })}>Promotions</button>
        <select className={pill("category")} aria-label="Rayon" value={get("category")} onChange={(e) => set({ category: e.target.value })}><option value="">Tous les rayons</option>{config.categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select>
        <select className={`pill${get("storeId") || get("chainId") ? " on" : ""}`} aria-label="Magasin" value={get("chainId") ? `chainId:${get("chainId")}` : get("storeId") && `storeId:${get("storeId")}`}
          onChange={(e) => { const [key, value] = e.target.value.split(":"); set({ storeId: "", chainId: "", ...(key && { [key]: value! }) }); }}>
          <option value="">Tous les magasins</option>
          {chains.length > 0 && <optgroup label="Enseignes">{chains.map(([id, name]) => <option key={id} value={`chainId:${id}`}>{name}</option>)}</optgroup>}
          <optgroup label="Magasins">{stores.data?.stores.map((s) => <option key={s.id} value={`storeId:${s.id}`}>{s.name}</option>)}</optgroup></select>
      </div>
      {more && <Dialog title="Filtres" onClose={() => setMore(false)}>
        <div className="form">
          <label>Marque<select value={get("brand")} onChange={(e) => set({ brand: e.target.value })}><option value="">Toutes</option>{config.brands.map((b) => <option key={b}>{b}</option>)}</select></label>
          <label>Prix maximum ({f.currencyLabel})<input inputMode="decimal" value={get("maxPrice")} onChange={(e) => set({ maxPrice: e.target.value })} /></label>
          {position
            ? <label>Distance<select value={get("distance")} onChange={(e) => set({ distance: e.target.value })}><option value="">Toutes</option>{[2, 5, 10, 25].map((d) => <option key={d} value={d}>Moins de {d} km</option>)}</select></label>
            : <button className="btn" onClick={() => locate().then(() => setGeoError(null), setGeoError)}>Filtrer par distance</button>}
          <ErrorText error={geoError} />
          <button className="btn primary" onClick={() => setMore(false)}>{results.data ? `Voir ${results.data.total} produit${results.data.total > 1 ? "s" : ""}` : "Voir les produits"}</button>
        </div></Dialog>}
      <section aria-live="polite">
        <div className="result-head">
          <b>{results.data && `${results.data.total} produit${results.data.total > 1 ? "s" : ""}`}</b>
          {active > 0 && <button className="btn small" onClick={() => setParams(q ? { q } : {}, { replace: true })}>Effacer les filtres</button>}
        </div>
        {results.isPending ? <Loading /> : results.error ? <ErrorText error={results.error} />
          : results.data.products.length ? <div className="rows" data-stale={results.isPlaceholderData || undefined}>{results.data.products.map((p) => <ProductRow key={p.id} product={p} />)}</div>
          : <Empty title="Aucun produit trouvé"><p>{active ? "Essayez avec moins de filtres." : "Vérifiez l'orthographe, ou ajoutez ce produit pour que chacun puisse comparer son prix."}</p>
              <Link className="btn primary" to={`/produit/nouveau?nom=${encodeURIComponent(q)}`}>Ajouter un produit</Link></Empty>}
        {results.data && results.data.total > PAGE && (
          <nav className="pager" aria-label="Pages de résultats">
            <button className="btn" disabled={page === 1} onClick={() => set({ page: String(page - 1) })}>Précédent</button>
            <span>Page {page} sur {Math.ceil(results.data.total / PAGE)}</span>
            <button className="btn" disabled={page * PAGE >= results.data.total} onClick={() => set({ page: String(page + 1) })}>Suivant</button>
          </nav>
        )}
      </section>
    </>
  );
}
