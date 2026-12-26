import { useQuery } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api, type ListSummary, type Product } from "./api";
import { formatKm, formatPack, unitLabel, useApp, useFormat } from "./context";
import { LoginRequired } from "./pages/Account";
import { Dialog, ErrorText, Freshness, Loading, Price, ProductImage, useAction } from "./ui";

/** « 1 pièce » n'apprend rien sur un article vendu seul. */
export const isSingle = (p: Product) => p.unit === "piece" && p.quantity === 1;

/** Une carte de résultat : le meilleur prix actuel, où le trouver et de quand il date. */
export function ProductRow({ product }: { product: Product }) {
  const f = useFormat();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const best = product.prices.find((p) => p.current);
  const last = product.prices[0];
  const saving = best?.promo?.regularAmount ? best.promo.regularAmount - best.amount : 0;
  return (
    <div className="product-card">
      <Link to={`/produit/${product.id}`} className="product-row">
        <ProductImage product={product} promo={best?.promo} />
        <div className="card-text">
          {best && <Price price={best} from={product.variants?.from} />}
          {saving > 0 && <span className="saving-tag">{f.money(saving)} de moins</span>}
          <strong>{product.variants?.name ?? product.name}</strong>
          {product.variants && <span className="muted">{product.variants.count} versions au choix</span>}
          <span className="muted">{[product.brand, isSingle(product) ? "" : formatPack(product.quantity, product.unit)].filter(Boolean).join(", ")}</span>
          {best ? <>
            {best.unitPrice !== best.amount && <span className="muted">{f.money(best.unitPrice)} {unitLabel(product.unit)}</span>}
            <span className="where">{best.storeName}{best.distanceKm !== null && ` à ${formatKm(best.distanceKm)}`}</span>
            <Freshness price={best} />
          </> : last ? <><span className="price old">Dernier prix : {f.money(last.amount)}</span><Freshness price={last} /></>
            : <span className="muted">Pas encore de prix ici</span>}
        </div>
      </Link>
      {/* Une version se choisit d'abord sur la fiche. */}
      {!product.variants && <button className="pick" aria-label={`Ajouter ${product.name} à une liste`} title="Ajouter à une liste" onClick={() => setAdding(true)}><span>{notice ? <Check size={20} /> : <Plus size={20} />}</span></button>}
      <span className="sr" role="status">{notice}</span>
      {adding && <AddToListDialog product={product} onClose={() => setAdding(false)} onDone={setNotice} />}
    </div>
  );
}

export function AddToListDialog({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: (message: string) => void }) {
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
