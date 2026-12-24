import { useQuery } from "@tanstack/react-query";
import { Check, ImagePlus, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { api, type Attributes, type Basis, type Criterion, type Offer, type Provider } from "../api";
import { ago, useApp, useFormat } from "../context";
import { Picture, tradePicture, tradeTone } from "../pictures";
import { Dialog, Empty, ErrorText, Loading, useAction } from "../ui";
import { LoginRequired } from "./Account";
import { BASIS, formatDuration, useTrades } from "./Services";

const REFRESH = ["provider", "trade", "trades", "config"];
const ISLANDS = ["Tahiti", "Moorea", "Bora Bora", "Raiatea", "Tahaa", "Huahine", "Maupiti", "Rangiroa", "Fakarava", "Tikehau", "Manihi", "Hao", "Nuku Hiva", "Hiva Oa", "Ua Pou", "Ua Huka", "Tubuai", "Rurutu", "Rimatara", "Raivavae"];

export function ProviderPage() {
  const id = Number(useParams().id);
  const { user } = useApp();
  const f = useFormat();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"profile" | "delete" | "offer" | Offer | null>(null);
  const query = useQuery({ queryKey: ["provider", id], queryFn: () => api<{ provider: Provider }>(`/providers/${id}`) });
  const confirm = useAction(() => api(`/providers/${id}/confirm`, { method: "POST" }), REFRESH);
  const removeOffer = useAction((offer: Offer) => api(`/offers/${offer.id}`, { method: "DELETE" }), REFRESH);
  const removePhoto = useAction((photo: string) => api(`/photos/${photo}`, { method: "DELETE" }), REFRESH);
  const upload = useAction(async (files: File[]) => { for (const file of files) await api(`/providers/${id}/photos`, { body: await shrink(file) }); }, REFRESH);
  const hide = useAction((hidden: boolean) => api(`/admin/providers/${id}/visibility`, { body: { hidden } }), REFRESH);
  const remove = useAction(() => api(`/providers/${id}`, { method: "DELETE" }), [...REFRESH, "my-provider"], () => navigate("/services", { replace: true }));
  if (query.isPending) return <Loading />;
  if (query.error) return <Empty title="Fiche indisponible"><p>{query.error.message}</p><Link className="btn" to="/services">Voir les services</Link></Empty>;
  const p = query.data.provider;
  return (
    <>
      {!p.photos.length && p.trades[0] && <div className={`product-image banner-image ${tradeTone(p.trades[0].familyId ?? p.trades[0].id)}`}><Picture name={tradePicture(p.trades[0].icon)} size={140} /></div>}
      {p.photos.length > 0 && <div className="gallery" tabIndex={0} role="group" aria-label="Photos">{p.photos.map((photo, i) => <figure key={photo}><img src={`/api/photos/${photo}`} alt={`${p.name}, photo ${i + 1}`} loading={i ? "lazy" : undefined} />
        {p.canEdit && <button className="icon-btn" aria-label={`Retirer la photo ${i + 1}`} onClick={() => removePhoto.mutate(photo)}><Trash2 size={18} /></button>}</figure>)}</div>}
      <section>
        <div><h1>{p.name}</h1><p className="muted">{[p.trades.map((t) => t.name).join(", "), p.address, p.area].filter(Boolean).join(" · ")}</p></div>
        {p.hidden && <p className="warn">Cette fiche est masquée par l'équipe.</p>}
        {p.description && <p>{p.description}</p>}
        <div className="actions">
          {p.phone && <a className="btn primary" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}><Phone size={20} aria-hidden />{p.phone}</a>}
          {p.canEdit && <><button className="btn" onClick={() => setDialog("profile")}><Pencil size={18} aria-hidden />Modifier</button>
            <label className="btn file"><ImagePlus size={20} aria-hidden />{upload.isPending ? "Envoi…" : "Ajouter des photos"}
              <input type="file" accept="image/*" multiple disabled={upload.isPending} onChange={(e: ChangeEvent<HTMLInputElement>) => { upload.mutate([...e.target.files ?? []]); e.target.value = ""; }} /></label></>}
          {user?.role === "admin" && <button className="btn" onClick={() => hide.mutate(!p.hidden)}>{p.hidden ? "Rendre visible" : "Masquer la fiche"}</button>}
        </div>
        <ErrorText error={upload.error ?? removePhoto.error ?? hide.error} />
      </section>
      <section>
        <div className="section-head"><h2>Formules et tarifs</h2>{p.canEdit && <div className="actions">
          {p.offers.length > 0 && <button className="btn small" disabled={confirm.isPending} onClick={() => confirm.mutate(undefined)}><Check size={18} aria-hidden />Mes tarifs sont à jour</button>}
          <button className="btn small primary" onClick={() => setDialog("offer")}><Plus size={18} aria-hidden />Ajouter une formule</button></div>}</div>
        <ErrorText error={confirm.error ?? removeOffer.error} />
        {!p.offers.length && <Empty title="Tarif non communiqué">{p.canEdit ? <p>Ajoutez au moins une formule pour apparaître dans les comparaisons.</p>
          : p.source && <><p>C'est votre entreprise ? Créez votre fiche pour présenter vos tarifs et vos photos.</p><Link className="btn" to="/ma-fiche">Créer ma fiche</Link></>}</Empty>}
        {p.offers.length > 0 && p.trades.map((t) => <div key={t.id} className="form">{p.trades.length > 1 && <h3>{t.name}</h3>}
          {!t.approved && <p className="warn">« {t.name} » est un nouveau métier. Vos formules seront visibles dans les recherches après l'accord de l'équipe.</p>}
          <ul className="offers">{p.offers.filter((o) => o.tradeId === t.id).map((o) => <li key={o.id} className={o.current ? "" : "old"}>
            <div><strong>{o.name}</strong>{o.description && <span>{o.description}</span>}
              {o.durationMinutes && <span className="muted">{formatDuration(o.durationMinutes)}</span>}
              <OfferTags attributes={o.attributes} criteria={t.criteria} />
              <span className="muted">{o.current ? "Mis à jour" : "Tarif ancien, à confirmer. Mis à jour"} {ago(o.confirmedAt)}{o.source && `. Source : ${o.source}`}</span>
              {p.canEdit && <div className="actions"><button className="btn small" onClick={() => setDialog(o)}>Modifier</button><button className="btn small danger" onClick={() => removeOffer.mutate(o)} aria-label={`Supprimer ${o.name}`}>Supprimer</button></div>}</div>
            <div className="offer-price">{o.isMinimum && <span className="muted">À partir de</span>}<b>{o.amount === null ? "Sur devis" : f.money(o.amount)}</b>{BASIS[o.basis].suffix && <span className="muted">{BASIS[o.basis].suffix}</span>}</div>
          </li>)}</ul></div>)}
        <p className="muted">{p.source ? <>Source : <a href={p.source.url ?? undefined}>{p.source.name}</a>{p.source.license && `, licence ${p.source.license}`}{p.source.date && `, mise à jour ${ago(p.source.date)}`}.</> : p.isDemo ? "Professionnel fictif, pour la démonstration." : "Informations fournies par le professionnel."}</p>
        {p.canEdit && <button className="btn danger" onClick={() => setDialog("delete")}>Supprimer la fiche</button>}
      </section>
      {dialog === "profile" && <Dialog title="Modifier la fiche" onClose={() => setDialog(null)}><ProfileForm provider={p} onDone={() => setDialog(null)} /></Dialog>}
      {dialog === "delete" && <Dialog title="Supprimer cette fiche ?" onClose={() => setDialog(null)}><p>Les formules et les photos seront effacées. Cette action est définitive.</p><ErrorText error={remove.error} /><button className="btn danger" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>Supprimer définitivement</button></Dialog>}
      {(dialog === "offer" || (dialog && typeof dialog === "object")) && <Dialog title={dialog === "offer" ? "Ajouter une formule" : "Modifier la formule"} onClose={() => setDialog(null)}>
        <OfferForm providerId={p.id} offer={dialog === "offer" ? null : dialog} defaultTrade={p.offers.at(-1)?.tradeId} onDone={() => setDialog(null)} /></Dialog>}
    </>
  );
}

function OfferTags({ attributes, criteria }: { attributes: Attributes; criteria: Criterion[] }) {
  const tags = criteria.flatMap((c) => { const v = attributes[c.id]; return v === true ? [c.name] : v ?? []; });
  return tags.length ? <span className="tags">{tags.map((t) => <span key={t}>{t}</span>)}</span> : null;
}

/** Les photos de téléphone sont réduites avant l'envoi, ce qui retire aussi le lieu de prise de vue. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("Cette photo ne peut pas être lue. Essayez un autre format."); });
  for (const [side, quality] of [[1280, 0.8], [1280, 0.6], [900, 0.6], [640, 0.5]] as const) {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size < 480_000) return blob;
  }
  throw new Error("Cette photo est trop lourde.");
}

export function MyProviderPage() {
  const { user } = useApp();
  const query = useQuery({ queryKey: ["my-provider", user?.id], queryFn: () => api<{ id: number | null }>("/me/provider"), enabled: !!user });
  const navigate = useNavigate();
  if (user && query.isPending) return <Loading />;
  if (query.data?.id) return <Navigate to={`/pro/${query.data.id}`} replace />;
  return (
    <div className="narrow"><h1>Présentez vos tarifs</h1>
      <p className="muted">Créez votre fiche, puis ajoutez vos formules et vos photos. Elle est gratuite et visible de tous.</p>
      {!user ? <LoginRequired reason="pour créer votre fiche" /> : <><ErrorText error={query.error} /><ProfileForm onDone={(id) => navigate(`/pro/${id}`, { replace: true })} /></>}
    </div>
  );
}

function ProfileForm({ provider, onDone }: { provider?: Provider; onDone: (id: number) => void }) {
  const { config, place } = useApp();
  const [form, setForm] = useState({ name: provider?.name ?? "", description: provider?.description ?? "", area: provider?.area ?? place.area ?? "", address: provider?.address ?? "", phone: provider?.phone ?? "" });
  const change = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const save = useAction(async () => provider ? (await api(`/providers/${provider.id}`, { method: "PATCH", body: form }), provider.id) : (await api<{ id: number }>("/providers", { body: form })).id,
    [...REFRESH, "my-provider"], onDone);
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <label>Nom de l'activité<input required maxLength={80} value={form.name} onChange={change("name")} /></label>
      <label>Présentation (facultatif)<textarea maxLength={1000} value={form.description} onChange={change("description")} /></label>
      <label>Île<input required maxLength={80} list="iles" value={form.area} onChange={change("area")} /></label>
      <datalist id="iles">{[...new Set([...config.areas.map((a) => a.name), ...ISLANDS])].map((i) => <option key={i} value={i} />)}</datalist>
      <label>Commune ou adresse (facultatif)<input maxLength={200} value={form.address} onChange={change("address")} /></label>
      <label>Téléphone (facultatif)<span className="muted">Il sera visible de tous.</span><input type="tel" maxLength={25} autoComplete="tel" value={form.phone} onChange={change("phone")} /></label>
      <ErrorText error={save.error} /><button className="btn primary" disabled={save.isPending}>{provider ? "Enregistrer" : "Créer ma fiche"}</button>
    </form>
  );
}

function OfferForm({ providerId, offer, defaultTrade, onDone }: { providerId: number; offer: Offer | null; defaultTrade?: number; onDone: () => void }) {
  const f = useFormat();
  const families = useTrades().data?.families ?? [];
  const [tradeId, setTradeId] = useState(String(offer?.tradeId ?? defaultTrade ?? ""));
  const [custom, setCustom] = useState({ name: "", familyId: "" });
  const [form, setForm] = useState({
    name: offer?.name ?? "", description: offer?.description ?? "", basis: offer?.basis ?? "fixed" as Basis, amount: offer?.amount ? f.editMoney(offer.amount) : "",
    isMinimum: offer?.isMinimum ?? false, duration: offer?.durationMinutes ? String(offer.durationMinutes) : "",
  });
  const [attributes, setAttributes] = useState<Attributes>(offer?.attributes ?? {});
  const criteria = useQuery({ queryKey: ["criteria", tradeId], queryFn: () => api<{ criteria: Criterion[] }>(`/trades/${tradeId}/criteria`), enabled: Number(tradeId) > 0 });
  const known = families.some((x) => x.trades.some((t) => String(t.id) === tradeId));
  const change = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const save = useAction(async () => {
    const amount = form.basis === "quote" ? null : f.parseMoney(form.amount);
    if (form.basis !== "quote" && (!amount || amount < 0)) throw new Error("Indiquez un prix en chiffres, par exemple 4500.");
    const id = tradeId === "new" ? (await api<{ id: number }>("/trades", { body: { name: custom.name, familyId: Number(custom.familyId) } })).id : Number(tradeId);
    const body = { tradeId: id, name: form.name, description: form.description, basis: form.basis, amount, isMinimum: form.isMinimum, durationMinutes: Math.round(Number(form.duration)) || null, attributes };
    return offer ? api(`/offers/${offer.id}`, { method: "PATCH", body }) : api(`/providers/${providerId}/offers`, { body });
  }, REFRESH, onDone);
  const pick = (c: Criterion, option: string) => setAttributes((old) => {
    const list = Array.isArray(old[c.id]) ? old[c.id] as string[] : [];
    return { ...old, [c.id]: list.includes(option) ? list.filter((x) => x !== option) : [...list, option] };
  });
  const yesNo = criteria.data?.criteria.filter((c) => c.kind === "yes_no") ?? [];
  return (
    <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(undefined); }}>
      <label>Métier<select required value={tradeId} onChange={(e) => { setTradeId(e.target.value); setAttributes({}); }}><option value="">Choisir…</option>
        {tradeId && tradeId !== "new" && !known && <option value={tradeId}>Métier proposé</option>}
        {families.map((x) => <optgroup key={x.id} label={x.name}>{x.trades.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}<option value="new">Mon métier n'est pas dans la liste</option></select></label>
      {tradeId === "new" && <><label>Votre métier<input required maxLength={60} value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} /></label>
        <label>Famille<select required value={custom.familyId} onChange={(e) => setCustom({ ...custom, familyId: e.target.value })}><option value="">Choisir…</option>{families.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></>}
      <label>Nom de la formule<input required maxLength={80} value={form.name} onChange={change("name")} placeholder="Coupe femme" /></label>
      <div className="pair"><label>Tarif<select value={form.basis} onChange={change("basis")}>{Object.entries(BASIS).map(([k, b]) => <option key={k} value={k}>{b.label}</option>)}</select></label>
        {form.basis !== "quote" && <label>Prix ({f.currencyLabel})<input required inputMode="decimal" value={form.amount} onChange={change("amount")} /></label>}</div>
      {form.basis !== "quote" && <label className="check"><input type="checkbox" checked={form.isMinimum} onChange={(e) => setForm({ ...form, isMinimum: e.target.checked })} />C'est un prix de départ</label>}
      {criteria.data?.criteria.filter((c) => c.kind === "choice").map((c) => <fieldset key={c.id}><legend>{c.name}</legend><div className="choices">{c.options.map((o) => <button key={o} type="button" className="pill" aria-pressed={Array.isArray(attributes[c.id]) && (attributes[c.id] as string[]).includes(o)} onClick={() => pick(c, o)}>{o}</button>)}</div></fieldset>)}
      {yesNo.length > 0 && <div>{yesNo.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={attributes[c.id] === true} onChange={(e) => setAttributes(({ [c.id]: _, ...rest }) => e.target.checked ? { ...rest, [c.id]: true } : rest)} />{c.name}</label>)}</div>}
      <label>Durée en minutes (facultatif)<input inputMode="numeric" value={form.duration} onChange={change("duration")} /></label>
      <label>Précisions (facultatif)<textarea maxLength={500} value={form.description} onChange={change("description")} /></label>
      <ErrorText error={save.error ?? criteria.error} /><button className="btn primary" disabled={save.isPending}>{offer ? "Enregistrer" : "Ajouter la formule"}</button>
    </form>
  );
}
