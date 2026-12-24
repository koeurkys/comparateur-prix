import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, type ListSummary, type Product } from "../api";
import { useApp } from "../context";
import { CategoryIcon, Empty, ErrorText, Loading, ProductRow } from "../ui";

export function HomePage() {
  const { user, config, place, settings } = useApp();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const offers = useQuery({
    queryKey: ["products", "offers", place],
    queryFn: () => api<{ products: Product[] }>("/products", { query: { ...place, promoOnly: true, sort: "discount", limit: 6 } }),
  });
  const lists = useQuery({ queryKey: ["lists"], queryFn: () => api<{ lists: ListSummary[] }>("/lists"), enabled: !!user });
  const submit = (e: FormEvent) => { e.preventDefault(); navigate(`/recherche?q=${encodeURIComponent(q.trim())}`); };

  return (
    <>
      <section className="hero">
        <h1>Trouvez le meilleur prix</h1>
        <form className="search" role="search" onSubmit={submit}>
          <Search size={22} aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Riz, café, code-barres…" aria-label="Produit, marque ou code-barres" enterKeyHint="search" />
          <button className="btn primary">Rechercher</button>
        </form>
      </section>
      {!!lists.data?.lists.length && (
        <section><h2>Mes listes</h2>
          <div className="chips">{lists.data.lists.slice(0, 4).map((l) => (
            <Link key={l.id} className="chip" to={`/listes/${l.id}`}>{l.name}<span className="muted">{l.itemCount - l.checkedCount} à acheter</span></Link>))}
          </div>
        </section>
      )}
      <section>
        <h2>Meilleures offres à {settings.area}</h2>
        {offers.isPending ? <Loading /> : offers.error ? <ErrorText error={offers.error} />
          : offers.data.products.length ? <div className="rows">{offers.data.products.map((p) => <ProductRow key={p.id} product={p} />)}</div>
          : <Empty title="Aucune promotion en cours"><p>Les promotions signalées en magasin apparaîtront ici.</p><Link className="btn" to="/recherche">Parcourir les produits</Link></Empty>}
      </section>
      <section>
        <h2>Rayons</h2>
        <div className="aisles">{config.categories.map((c) => <Link key={c.slug} to={`/recherche?category=${c.slug}`}><CategoryIcon slug={c.slug} />{c.name}</Link>)}</div>
      </section>
    </>
  );
}
