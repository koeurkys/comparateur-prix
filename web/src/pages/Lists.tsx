import { useQuery } from "@tanstack/react-query";
import { Minus, Plus, Share2, Trash2, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type Basket, type List, type ListItem, type ListSummary, type Product, type Swap, type Variant } from "../api";
import { formatPack, useApp, useFormat } from "../context";
import { Dialog, Empty, ErrorText, Loading, useAction } from "../ui";
import { LoginRequired } from "./Account";

export function ListsPage() {
  const { user } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const lists = useQuery({ queryKey: ["lists"], queryFn: () => api<{ lists: ListSummary[] }>("/lists"), enabled: !!user });
  const create = useAction((n: string) => api<{ id: string }>("/lists", { body: { name: n } }), ["lists"], (r) => navigate(`/listes/${r.id}`));
  if (!user) return <div className="narrow"><h1>Mes listes de courses</h1><LoginRequired reason="pour créer vos listes et les retrouver sur tous vos appareils" /></div>;
  return (
    <div className="narrow">
      <h1>Mes listes de courses</h1>
      <form className="add-bar" onSubmit={(e) => { e.preventDefault(); create.mutate(name); }}>
        <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Courses de la semaine" aria-label="Nom de la nouvelle liste" />
        <button className="btn primary" disabled={create.isPending}>Créer la liste</button></form>
      <ErrorText error={create.error ?? lists.error} />
      {lists.isPending ? <Loading /> : !lists.data?.lists.length ? <Empty title="Aucune liste pour le moment"><p>Donnez un nom à votre première liste, puis ajoutez vos produits.</p></Empty>
        : <ul className="list-cards">{lists.data.lists.map((l) => <li key={l.id}><Link to={`/listes/${l.id}`}><strong>{l.name}</strong>
            <span className="muted">{l.itemCount === 0 ? "Liste vide" : l.itemCount === l.checkedCount ? "Tout est acheté" : `${l.itemCount - l.checkedCount} sur ${l.itemCount} à acheter`}</span>
            {l.memberCount > 1 && <span className="muted"><Users size={16} aria-hidden /> {l.memberCount} personnes</span>}</Link></li>)}</ul>}
    </div>
  );
}

export function ListPage() {
  const id = useParams().id!;
  const { user } = useApp();
  const navigate = useNavigate();
  // Relue toutes les 5 secondes : les proches voient les articles cochés pendant les courses.
  const query = useQuery({ queryKey: ["list", id], queryFn: () => api<{ list: List }>(`/lists/${id}`), enabled: !!user, refetchInterval: 5_000 });
  const [dialog, setDialog] = useState<"share" | "delete" | null>(null);
  const refresh = ["list", "lists", "basket"];
  const update = useAction((v: { item: ListItem; patch: Partial<ListItem> }) => api(`/lists/${id}/items/${v.item.id}`, { method: "PATCH", body: v.patch }), refresh);
  const remove = useAction((item: ListItem) => api(`/lists/${id}/items/${item.id}`, { method: "DELETE" }), refresh);
  const leave = useAction((own: boolean) => api(own ? `/lists/${id}` : `/lists/${id}/members/${user!.id}`, { method: "DELETE" }), ["lists"], () => navigate("/listes", { replace: true }));
  if (!user) return <LoginRequired reason="pour ouvrir cette liste" />;
  if (query.isPending) return <Loading />;
  if (!query.data) return <Empty title="Liste indisponible"><p>{query.error?.message}</p><Link className="btn" to="/listes">Voir mes listes</Link></Empty>;
  const list = query.data.list;
  const own = list.role === "owner";
  return (
    <>
      <div className="section-head"><h1>{list.name}</h1>
        <div className="actions">
          <button className="btn" onClick={() => setDialog("share")}><Share2 size={18} aria-hidden />{list.members.length > 1 ? `Partagée à ${list.members.length}` : "Partager"}</button>
          <button className="btn" onClick={() => setDialog("delete")}>{own ? "Supprimer" : "Quitter"}</button></div></div>
      <div className="list-layout">
        <section>
          <ItemAdder listId={id} />
          <ErrorText error={update.error ?? remove.error} />
          {!list.items.length ? <Empty title="Votre liste est vide"><p>Cherchez un produit ci-dessus pour connaître son prix, ou écrivez simplement ce qu'il vous faut.</p></Empty>
            : <ul className="items">{list.items.map((item) => (
              <li key={item.id} className={item.checked ? "done" : ""}>
                <label className="check"><input type="checkbox" checked={update.isPending && update.variables.item.id === item.id ? (update.variables.patch.checked ?? item.checked) : item.checked}
                  onChange={(e) => update.mutate({ item, patch: { checked: e.target.checked } })} aria-label={`${item.name} acheté`} /></label>
                <div className="item-name">{item.productId ? <Link to={`/produit/${item.productId}`}>{item.name}</Link> : item.name}
                  {item.productId && <span className="muted">{[item.brand, formatPack(item.packQuantity!, item.unit!)].filter(Boolean).join(", ")}</span>}</div>
                <div className="stepper">{item.quantity > 1
                  ? <button className="icon-btn" disabled={update.isPending} onClick={() => update.mutate({ item, patch: { quantity: item.quantity - 1 } })} aria-label={`Moins de ${item.name}`}><Minus size={18} /></button>
                  : <button className="icon-btn" disabled={remove.isPending} onClick={() => remove.mutate(item)} aria-label={`Retirer ${item.name}`}><Trash2 size={18} /></button>}
                  <span aria-label={`Quantité ${item.quantity}`}>{item.quantity}</span>
                  <button className="icon-btn" disabled={item.quantity >= 999 || update.isPending} onClick={() => update.mutate({ item, patch: { quantity: item.quantity + 1 } })} aria-label={`Plus de ${item.name}`}><Plus size={18} /></button></div>
              </li>))}</ul>}
        </section>
        <BasketPanel list={list} />
      </div>
      {dialog === "share" && <ShareDialog list={list} onClose={() => setDialog(null)} />}
      {dialog === "delete" && <Dialog title={own ? "Supprimer cette liste ?" : "Quitter cette liste ?"} onClose={() => setDialog(null)}>
        <p>{own ? `« ${list.name} » disparaîtra aussi pour les personnes avec qui vous la partagez.` : "Il faudra une nouvelle invitation pour y revenir."}</p><ErrorText error={leave.error} />
        <button className="btn danger" disabled={leave.isPending} onClick={() => leave.mutate(own)}>{own ? "Supprimer la liste" : "Quitter la liste"}</button></Dialog>}
    </>
  );
}

function ItemAdder({ listId }: { listId: string }) {
  const { place } = useApp();
  const f = useFormat();
  const [text, setText] = useState("");
  // Un article vendu en plusieurs versions : on choisit laquelle avant de l'ajouter.
  const [choosing, setChoosing] = useState<Product | null>(null);
  const q = text.trim();
  const results = useQuery({ queryKey: ["products", "suggest", q, place], enabled: q.length >= 2,
    queryFn: () => api<{ products: Product[] }>("/products", { query: { ...place, q, grouped: true, limit: 6 } }) });
  const versions = useQuery({ queryKey: ["product", choosing?.id, place], enabled: !!choosing, queryFn: () => api<{ variants: Variant[] }>(`/products/${choosing!.id}`, { query: place }) });
  const add = useAction((body: object) => api(`/lists/${listId}/items`, { body }), ["list", "lists", "basket"], () => { setText(""); setChoosing(null); });
  const submit = (e: FormEvent) => { e.preventDefault(); if (q) add.mutate({ label: q }); };
  return (
    <div className="adder">
      <form className="add-bar" onSubmit={submit}><input value={text} maxLength={120} onChange={(e) => { setText(e.target.value); setChoosing(null); }} placeholder="Ajouter un article" aria-label="Ajouter un article" /><button className="btn" disabled={!q || add.isPending}>Ajouter</button></form>
      <ErrorText error={add.error ?? versions.error} />
      {choosing && <ul className="suggestions"><li><button onClick={() => setChoosing(null)}><span>Retour</span></button></li>
        {versions.data?.variants.map((v) => <li key={v.id}><button disabled={add.isPending} onClick={() => add.mutate({ productId: v.id })}><span>{v.label}</span><b>{v.amount !== null ? f.money(v.amount) : ""}</b></button></li>)}</ul>}
      {!choosing && q.length >= 2 && results.data && <ul className="suggestions">{results.data.products.map((p) => { const best = p.prices.find((x) => x.current);
        return <li key={p.id}><button disabled={add.isPending} onClick={() => (p.variants ? setChoosing(p) : add.mutate({ productId: p.id }))}><span>{p.variants?.name ?? p.name} <span className="muted">{[p.brand, p.variants ? `${p.variants.count} versions` : formatPack(p.quantity, p.unit)].filter(Boolean).join(", ")}</span></span><b>{best ? `dès ${f.money(best.amount)}` : ""}</b></button></li>; })}
        {!results.data.products.length && <li className="muted">Aucun produit connu. « Ajouter » le note sans prix.</li>}</ul>}
    </div>
  );
}

function BasketPanel({ list }: { list: List }) {
  const { place, settings, position, updateSettings } = useApp();
  const f = useFormat();
  const [mode, setMode] = useState<"single" | "split">("single");
  const signature = list.items.map((i) => `${i.productId}:${i.quantity}:${i.checked}`).join();
  const basket = useQuery({ queryKey: ["basket", list.id, signature, place, settings], placeholderData: (old: Basket | undefined) => old,
    queryFn: () => api<Basket>(`/lists/${list.id}/basket`, { query: { ...place, costPerKm: settings.costPerKm, maxStores: settings.maxStores } }) });
  const b = basket.data;
  if (basket.error) return <aside className="basket"><h2>Estimation du panier</h2><ErrorText error={basket.error} /></aside>;
  if (!b) return <aside className="basket"><Loading /></aside>;
  const storeName = (id: number) => b.stores.find((s) => s.id === id)?.name ?? "";
  const productName = (id: number) => b.products.find((p) => p.id === id)?.name ?? list.items.find((i) => i.productId === id)?.name ?? "";
  const best = b.singleStore.find((s) => s.storeId === b.bestStoreId);
  const priced = b.itemCount - b.unpricedProductIds.length;
  const swaps = <Swaps list={list} basket={b} swaps={b.swaps[mode]} mode={mode} stale={basket.isPlaceholderData} />;
  return (
    <aside className="basket"><h2>Estimation du panier</h2>
      {!best ? <p className="muted">{b.itemCount ? "Aucun prix récent pour ces produits." : "Ajoutez des produits avec un prix pour comparer les magasins."}</p> : <>
        <div className="segmented" role="group" aria-label="Façon de faire les courses"><button aria-pressed={mode === "single"} onClick={() => setMode("single")}>Un seul magasin</button><button aria-pressed={mode === "split"} onClick={() => setMode("split")}>Plusieurs magasins</button></div>
        {mode === "single" ? <>
          <div className="total"><span>{storeName(best.storeId)}</span><b>{f.money(best.total)}</b></div>
          <p className="muted">{best.knownCount} prix connu{best.knownCount > 1 ? "s" : ""} sur {priced}.{best.estimatedProductIds.length > 0 && ` ${f.money(best.estimatedTotal)} sont estimés d'après les autres magasins.`}
            {b.singleStore.some((s) => s.total < best.total) && " Ce magasin est retenu car ses prix sont mieux connus que ceux d'un total plus bas."}</p>
          {swaps}
          <ol className="store-totals">{b.singleStore.filter((s) => s !== best).map((s) => <li key={s.storeId}><span>{storeName(s.storeId)}<span className="muted">{s.knownCount} prix sur {priced}{s.estimatedProductIds.length > 0 && ", total en partie estimé"}</span></span><b>{f.money(s.total)}</b></li>)}</ol>
        </> : b.split && <>
          <div className="total"><span>{b.split.stores.length === 1 ? "Un seul magasin suffit" : `${b.split.stores.length} magasins`}</span><b>{f.money(b.split.total)}</b></div>
          {b.splitSavings !== null && b.splitSavings > 0 && <p className="saving">Économie possible : {f.money(b.splitSavings)} par rapport à {storeName(best.storeId)}, sur les prix connus dans les deux cas.</p>}
          {swaps}
          {b.split.stores.map((s) => <div key={s.storeId} className="split-store"><div><strong>{storeName(s.storeId)}</strong><b>{f.money(s.subtotal)}</b></div><p className="muted">{s.productIds.map(productName).join(", ")}</p></div>)}
          <label className="inline">Au plus<select value={settings.maxStores} onChange={(e) => updateSettings({ maxStores: Number(e.target.value) })}><option value={2}>2 magasins</option><option value={3}>3 magasins</option></select></label>
        </>}
        <p className="muted">{b.travelIncluded ? `Trajets inclus : ${f.money(settings.costPerKm)} par km, à vol d'oiseau.` : <>Trajets non compris. <Link to="/compte">{position ? "Indiquer un coût par km" : "Régler le trajet"}</Link></>}</p>
      </>}
      {b.unpricedProductIds.length > 0 && <p className="warn">Sans prix récent, non comptés : {b.unpricedProductIds.map(productName).join(", ")}.</p>}
      {b.freeTextCount > 0 && <p className="muted">{b.freeTextCount} article{b.freeTextCount > 1 ? "s" : ""} écrit{b.freeTextCount > 1 ? "s" : ""} à la main, non compté{b.freeTextCount > 1 ? "s" : ""}.</p>}
    </aside>
  );
}

/** Rien n'est remplacé sans l'accord de la personne, et un échange s'annule. */
function Swaps({ list, basket, swaps, mode, stale }: { list: List; basket: Basket; swaps: Swap[]; mode: "single" | "split"; stale: boolean }) {
  const f = useFormat();
  const [last, setLast] = useState<{ item: ListItem; name: string } | null>(null);
  const change = useAction((v: { item: ListItem; productId: number; quantity: number; name: string | null }) =>
    api(`/lists/${list.id}/items/${v.item.id}`, { method: "PATCH", body: { productId: v.productId, quantity: v.quantity } }), ["list", "basket"],
  (_, v) => setLast(v.name ? { item: v.item, name: v.name } : null));
  const describe = (p: { name: string; brand?: string | null; packQuantity?: number | null; unit?: ListItem["unit"] }, quantity: number) =>
    `${quantity > 1 ? `${quantity} × ` : ""}${[p.name, p.brand, p.packQuantity && p.unit && formatPack(p.packQuantity, p.unit)].filter(Boolean).join(", ")}`;
  const undoable = last && list.items.some((i) => i.id === last.item.id && i.productId !== last.item.productId);
  const shown = swaps.flatMap((swap) => { const item = list.items.find((i) => i.id === swap.itemId); return item ? [{ swap, item }] : []; });
  if (!shown.length && !undoable && !change.error) return null;
  return (
    <section className="swaps"><h3>Équivalents moins chers</h3>
      <ErrorText error={change.error} />
      {undoable && <div className="notice" role="status"><span>{last.name} est dans la liste à la place de {last.item.name}{last.item.brand && ` ${last.item.brand}`}.</span>
        <button className="btn small" disabled={change.isPending} onClick={() => change.mutate({ item: last.item, productId: last.item.productId!, quantity: last.item.quantity, name: null })}>Annuler</button></div>}
      <ul>{shown.map(({ swap, item }) => <li key={swap.itemId}>
        <div><Link to={`/produit/${swap.product.id}`}>{describe(swap.product, swap.quantity)}</Link>
          <span className="muted">au lieu de {describe(item, item.quantity)}</span>
          <span><b>{f.money(swap.savings)} de moins</b>, total {f.money(swap.total)}{mode === "single" && swap.storeIds[0] !== basket.bestStoreId && ` chez ${basket.stores.find((s) => s.id === swap.storeIds[0])?.name}`}</span></div>
        <button className="btn small" disabled={change.isPending || stale} aria-label={`Remplacer ${item.name} par ${swap.product.name} ${swap.product.brand}`}
          onClick={() => change.mutate({ item, productId: swap.product.id, quantity: swap.quantity, name: [swap.product.name, swap.product.brand].filter(Boolean).join(" ") })}>Remplacer</button>
      </li>)}</ul>
    </section>
  );
}

function ShareDialog({ list, onClose }: { list: List; onClose: () => void }) {
  const own = list.role === "owner";
  const [copied, setCopied] = useState(false);
  const toggle = useAction((enabled: boolean) => api(`/lists/${list.id}/share`, { body: { enabled } }), ["list"]);
  const removeMember = useAction((userId: string) => api(`/lists/${list.id}/members/${userId}`, { method: "DELETE" }), ["list", "lists"]);
  const link = list.inviteToken && `${location.origin}/rejoindre/${list.inviteToken}`;
  return (
    <Dialog title="Partager la liste" onClose={onClose}>
      {own && (link ? <><p>Toute personne qui ouvre ce lien et se connecte peut modifier la liste.</p>
        <input readOnly value={link} aria-label="Lien d'invitation" onFocus={(e) => e.target.select()} />
        <div className="actions"><button className="btn primary" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true), () => {})}>{copied ? "Lien copié" : "Copier le lien"}</button><button className="btn" onClick={() => toggle.mutate(false)}>Désactiver le lien</button></div></>
        : <><p>Créez un lien à envoyer à votre famille ou à vos proches. Vous pourrez le désactiver à tout moment.</p><button className="btn primary" disabled={toggle.isPending} onClick={() => toggle.mutate(true)}>Créer un lien</button></>)}
      <ErrorText error={toggle.error ?? removeMember.error} />
      <h3>Personnes</h3>
      <ul className="members">{list.members.map((m) => <li key={m.id}>{m.displayName}{m.role === "owner" ? <span className="muted">a créé la liste</span> : own && <button className="btn small" onClick={() => removeMember.mutate(m.id)}>Retirer</button>}</li>)}</ul>
    </Dialog>
  );
}

export function JoinPage() {
  const { token } = useParams();
  const { user } = useApp();
  const navigate = useNavigate();
  const join = useAction(() => api<{ id: string }>("/lists/join", { body: { token } }), ["lists"], (r) => navigate(`/listes/${r.id}`, { replace: true }));
  return (
    <div className="narrow"><h1>Invitation à une liste de courses</h1>
      {!user ? <LoginRequired reason="pour rejoindre la liste" /> : <><p>Vous pourrez voir, ajouter et cocher les articles de cette liste.</p><ErrorText error={join.error} /><button className="btn primary" disabled={join.isPending} onClick={() => join.mutate(undefined)}>Rejoindre la liste</button></>}
    </div>
  );
}
