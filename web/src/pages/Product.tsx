import { useQuery } from "@tanstack/react-query";
import { ListPlus, Tag } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, type ListSummary, type Product, type Store, type Unit } from "../api";
import { formatKm, formatPack, unitLabel, useApp, useFormat } from "../context";
import { Dialog, Empty, ErrorText, Freshness, Loading, Price, ProductImage, ProductRow, useAction } from "../ui";
import { LoginRequired } from "./Account";
import { PriceHistory } from "./History";

export function ProductPage() {
  const id = Number(useParams().id);
  const { place } = useApp();
  const f = useFormat();
  const [dialog, setDialog] = useState<"price" | "list" | null>(null);
  const [notice, setNotice] = useState("");
  const query = useQuery({
    queryKey: ["product", id, place], queryFn: () => api<{ product: Product; similar: Product[] }>(`/products/${id}`, { query: place }),
  });
  if (query.isPending) return <Loading />;
  if (query.error) return <Empty title="Produit indisponible"><p>{query.error.message}</p><Link className="btn" to="/recherche">Chercher un autre produit</Link></Empty>;
  const { product, similar } = query.data;
  const current = product.prices.filter((p) => p.current);
  const best = current[0], highest = current.at(-1);

  return (
    <>
      <div className="product-head">
        <ProductImage product={product} promo={best?.promo} />
        <div className="product-title">
          <div><h1>{product.name}</h1>
            <p className="muted">{[product.brand, formatPack(product.quantity, product.unit), product.categoryName].filter(Boolean).join(", ")}</p></div>
          {best && <div className="best"><Price price={best} /><p>chez <b>{best.storeName}</b>, le moins cher</p>
            {best.unitPrice !== best.amount && <p className="muted">{f.money(best.unitPrice)} {unitLabel(product.unit)}</p>}<Freshness price={best} /></div>}
          <div className="actions">
            <button className="btn primary" onClick={() => setDialog("list")}><ListPlus size={20} aria-hidden />Ajouter à une liste</button>
            <button className="btn" onClick={() => setDialog("price")}><Tag size={20} aria-hidden />Signaler un prix</button>
          </div>
        </div>
      </div>
      <p className="notice" role="status" hidden={!notice}>{notice}</p>
      <section>
        <h2>Comparer les magasins</h2>
        {!product.prices.length ? <Empty title="Pas encore de prix à cet endroit"><p>Vous l'avez vu en rayon ? Soyez la première personne à indiquer son prix.</p><button className="btn primary" onClick={() => setDialog("price")}>Signaler un prix</button></Empty> : <>
          {!best && <p className="warn">Aucun prix récent. Les montants ci-dessous sont anciens et ont pu changer.</p>}
          {best && highest && highest.amount > best.amount && <p>Jusqu'à <b>{f.money(highest.amount - best.amount)}</b> d'écart entre les magasins pour ce produit.</p>}
          <ul className="offers">{product.prices.map((p) => (
            <li key={p.storeId} className={p.current ? "" : "old"}>
              <div><strong>{p.storeName}</strong>
                {p.distanceKm !== null && <span className="muted">À {formatKm(p.distanceKm)}</span>}
                <Freshness price={p} />
                {p.promo && <span className="promo-line">Promotion{p.promo.percent ? ` de ${p.promo.percent} %` : ""}{p.promo.endsOn && `, jusqu'au ${f.day(p.promo.endsOn)}`}</span>}
              </div>
              <div className="offer-price"><b>{f.money(p.amount)}</b>
                {best && p.current && p.amount > best.amount && <span className="muted">+{f.money(p.amount - best.amount)}</span>}</div>
            </li>))}</ul>
          <details className="more"><summary>D'où viennent ces prix ?</summary>
            <div className="scroll"><table><thead><tr><th>Magasin</th><th>Source</th><th>Vu le</th><th className="num">Confiance</th></tr></thead>
              <tbody>{product.prices.map((p) => <tr key={p.storeId}><td>{p.storeName}</td><td>{p.source}</td><td>{f.dateTime(p.lastVerifiedAt)}</td><td className="num">{p.confidence} / 100</td></tr>)}</tbody></table></div>
            {product.gtin && <p className="muted">Code-barres du produit : {product.gtin}</p>}</details></>}
      </section>
      {!!product.prices.length && <PriceHistory key={product.id} productId={product.id} initialStore={best?.storeId} />}
      {!!similar.length && <section><h2>Produits similaires moins chers</h2><p className="muted">Comparés au prix {unitLabel(product.unit).replace(/^le |^la /, "au ").replace("au pièce", "à la pièce")}. Vérifiez qu'ils vous conviennent.</p><div className="rows">{similar.map((p) => <ProductRow key={p.id} product={p} />)}</div></section>}
      {dialog === "price" && <PriceDialog product={product} onClose={() => setDialog(null)} onDone={setNotice} />}
      {dialog === "list" && <AddToListDialog product={product} onClose={() => setDialog(null)} onDone={setNotice} />}
    </>
  );
}

function PriceDialog({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: (message: string) => void }) {
  const { user, place } = useApp();
  const f = useFormat();
  const stores = useQuery({ queryKey: ["stores", place], queryFn: () => api<{ stores: Store[] }>("/stores", { query: place }), enabled: !!user });
  const [form, setForm] = useState({ storeId: "", amount: "", isPromo: false, regular: "", endsOn: "", observedOn: f.today() });
  const [invalid, setInvalid] = useState<Error | null>(null);
  const save = useAction((body: object) => api<{ outcome: string }>("/prices", { body }), ["product", "products", "history", "basket", "stores"], (r) => {
    onDone(r.outcome === "quarantined" ? "Merci. Ce prix est très différent des prix connus : il sera affiché après vérification."
      : r.outcome === "confirmed" ? "Merci, vous avez confirmé ce prix." : "Merci, votre prix est enregistré.");
    onClose();
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = f.parseMoney(form.amount), regular = form.regular ? f.parseMoney(form.regular) : null;
    if (!amount || amount < 0 || (form.regular && (!regular || regular < 0))) return setInvalid(new Error("Indiquez un prix en chiffres, par exemple 450."));
    setInvalid(null);
    save.mutate({ productId: product.id, storeId: Number(form.storeId), amount, isPromo: form.isPromo, observedOn: form.observedOn,
      regularAmount: form.isPromo ? regular : null, promoEndsOn: form.isPromo && form.endsOn ? form.endsOn : null });
  };
  return (
    <Dialog title="Signaler un prix" onClose={onClose}>
      {!user ? <LoginRequired reason="pour signaler un prix" /> : (
        <form className="form" onSubmit={submit}>
          <p className="muted">{product.name}, {formatPack(product.quantity, product.unit)}</p>
          <label>Magasin<select required value={form.storeId} onChange={(e) => setForm({ ...form, storeId: e.target.value })}><option value="">Choisir…</option>{stores.data?.stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Prix en rayon ({f.currencyLabel})<input required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
          <label>Vu le<input required type="date" max={f.today()} value={form.observedOn} onChange={(e) => setForm({ ...form, observedOn: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={form.isPromo} onChange={(e) => setForm({ ...form, isPromo: e.target.checked })} />C'est une promotion</label>
          {form.isPromo && <><label>Prix hors promotion ({f.currencyLabel}), si affiché<input inputMode="decimal" value={form.regular} onChange={(e) => setForm({ ...form, regular: e.target.value })} /></label>
            <label>Fin de la promotion, si affichée<input type="date" value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} /></label></>}
          <ErrorText error={invalid ?? stores.error ?? save.error} />
          <button className="btn primary" disabled={save.isPending}>Enregistrer le prix</button>
        </form>)}
    </Dialog>
  );
}

function AddToListDialog({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: (message: string) => void }) {
  const { user } = useApp();
  const lists = useQuery({ queryKey: ["lists"], queryFn: () => api<{ lists: ListSummary[] }>("/lists"), enabled: !!user });
  const [name, setName] = useState("Mes courses");
  const [quantity, setQuantity] = useState(1);
  const add = useAction(async (list: { id?: string; name: string }) => {
    const id = list.id ?? (await api<{ id: string }>("/lists", { body: { name: list.name } })).id;
    await api(`/lists/${id}/items`, { body: { productId: product.id, quantity } });
    return list.name;
  }, ["lists", "list", "basket"], (listName) => { onDone(`Ajouté à « ${listName} ».`); onClose(); });
  return (
    <Dialog title="Ajouter à une liste" onClose={onClose}>
      {!user ? <LoginRequired reason="pour créer vos listes" /> : lists.isPending ? <Loading /> : (
        <div className="form">
          <label>Quantité<input type="number" min={1} max={999} value={quantity} onChange={(e) => setQuantity(Math.min(999, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))} /></label>
          {lists.data?.lists.map((l) => <button key={l.id} className="btn" disabled={add.isPending} onClick={() => add.mutate(l)}>{l.name}</button>)}
          <form className="new-list" onSubmit={(e) => { e.preventDefault(); add.mutate({ name }); }}>
            <label>Nouvelle liste<input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label><button className="btn primary" disabled={add.isPending}>Créer et ajouter</button></form>
          <ErrorText error={lists.error ?? add.error} />
        </div>)}
    </Dialog>
  );
}

const UNITS: Record<string, { label: string; unit: Unit; factor: number }> = {
  g: { label: "grammes", unit: "g", factor: 1 }, kg: { label: "kilos", unit: "g", factor: 1000 },
  ml: { label: "millilitres", unit: "ml", factor: 1 }, l: { label: "litres", unit: "ml", factor: 1000 }, piece: { label: "pièces", unit: "piece", factor: 1 },
};
export function NewProductPage() {
  const { user, config } = useApp();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const initial = params.get("nom") ?? "";
  const code = /^\d{8,14}$/.test(initial);
  const [form, setForm] = useState({ name: code ? "" : initial, gtin: code ? initial : "", brand: "", category: "", quantity: "", unit: "g" });
  const change = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const save = useAction(() => {
    const u = UNITS[form.unit]!;
    return api<{ id: number }>("/products", { body: { name: form.name, brand: form.brand, category: form.category, gtin: form.gtin || null, unit: u.unit, quantity: (Number(form.quantity.replace(",", ".")) || 0) * u.factor } });
  }, ["products", "config"], (r) => navigate(`/produit/${r.id}`, { replace: true }));
  return (
    <div className="narrow">
      <h1>Ajouter un produit</h1>
      {!user ? <LoginRequired reason="pour ajouter un produit" /> : (
        <form className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
          <label>Nom<input required maxLength={120} value={form.name} onChange={change("name")} placeholder="Riz long grain" /></label>
          <label>Marque (facultatif)<input maxLength={80} value={form.brand} onChange={change("brand")} /></label>
          <label>Rayon<select required value={form.category} onChange={change("category")}><option value="">Choisir…</option>{config.categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</select></label>
          <div className="pair"><label>Format<input required inputMode="decimal" value={form.quantity} onChange={change("quantity")} placeholder="1" /></label>
            <label>Unité<select value={form.unit} onChange={change("unit")}>{Object.entries(UNITS).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}</select></label></div>
          <label>Code-barres (facultatif)<input inputMode="numeric" value={form.gtin} onChange={change("gtin")} /></label>
          <ErrorText error={save.error} />
          <button className="btn primary" disabled={save.isPending}>Ajouter le produit</button>
        </form>)}
    </div>
  );
}
