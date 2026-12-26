import { useQuery } from "@tanstack/react-query";
import { Bell, BellRing, CalendarDays, ChevronRight, Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ago, useApp, useFormat } from "../context";
import { api, type AppEvent, type Follow, type Notifications, type Product } from "../api";
import { ProductRow } from "../ProductCard";
import { disablePush, enablePush, type PushState, pushState } from "../push";
import { Dialog, Empty, ErrorText, Loading, useAction } from "../ui";
import { LoginRequired } from "./Account";

export function useFollows() {
  const { user } = useApp();
  return useQuery({ queryKey: ["follows"], queryFn: () => api<{ follows: Follow[] }>("/follows"), enabled: !!user });
}
export function useNotifications() {
  const { user } = useApp();
  return useQuery({ queryKey: ["notifications"], queryFn: () => api<Notifications>("/notifications"), enabled: !!user, staleTime: 60_000, refetchInterval: 300_000 });
}

/** Bouton de la fiche produit : suivre, changer le prix souhaité ou arrêter. */
export function FollowButton({ product, onDone }: { product: Product; onDone: (message: string) => void }) {
  const followed = useFollows().data?.follows.find((f) => f.productId === product.id);
  const [open, setOpen] = useState(false);
  return <>
    <button className="btn" onClick={() => setOpen(true)}>{followed ? <BellRing size={20} aria-hidden /> : <Bell size={20} aria-hidden />}{followed ? "Prix suivi" : "Suivre le prix"}</button>
    {open && <FollowDialog product={product} followed={followed} onClose={() => setOpen(false)} onDone={onDone} />}
  </>;
}

function FollowDialog({ product, followed, onClose, onDone }: { product: Product; followed?: Follow; onClose: () => void; onDone: (message: string) => void }) {
  const { user, settings } = useApp();
  const f = useFormat();
  const best = product.prices.find((p) => p.current)?.amount;
  const [wanted, setWanted] = useState(!!followed?.target);
  const [target, setTarget] = useState(followed?.target ? f.editMoney(followed.target) : "");
  const [invalid, setInvalid] = useState<Error | null>(null);
  const save = useAction((amount: number | null) => api("/follows", { body: { productId: product.id, area: settings.area, target: amount } }), ["follows"],
    () => { onDone(`Vous suivez ce prix à ${settings.area}. Retrouvez vos alertes dans « Compte ».`); onClose(); });
  const stop = useAction(() => api(`/follows/${product.id}`, { method: "DELETE" }), ["follows"], () => { onDone("Vous ne suivez plus ce prix."); onClose(); });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amount = wanted ? f.parseMoney(target) : null;
    if (wanted && (!amount || amount < 0)) return setInvalid(new Error("Indiquez un prix en chiffres, par exemple 450."));
    if (amount && best && amount >= best) return setInvalid(new Error(`Le meilleur prix est déjà de ${f.money(best)}. Indiquez un montant plus bas.`));
    setInvalid(null);
    save.mutate(amount);
  };
  return (
    <Dialog title="Suivre le prix" onClose={onClose}>
      {!user ? <LoginRequired reason="pour suivre un prix" /> : (
        <form className="form" onSubmit={submit}>
          <fieldset><legend>Me prévenir</legend>
            <label className="check"><input type="radio" name="quand" checked={!wanted} onChange={() => setWanted(false)} />À chaque baisse</label>
            <label className="check"><input type="radio" name="quand" checked={wanted} onChange={() => setWanted(true)} />Quand le prix atteint un montant</label></fieldset>
          {wanted && <label>Prix souhaité ({f.currencyLabel})<input required inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></label>}
          <p className="muted">Seuls les prix vérifiés à {settings.area} déclenchent une alerte.</p>
          <ErrorText error={invalid ?? save.error ?? stop.error} />
          <button className="btn primary" disabled={save.isPending}>{followed ? "Enregistrer" : "Suivre ce prix"}</button>
          {followed && <button type="button" className="btn danger" disabled={stop.isPending} onClick={() => stop.mutate(undefined)}>Ne plus suivre</button>}
        </form>)}
    </Dialog>
  );
}

/** Un interrupteur par appareil : le navigateur demande l'accord au premier usage. */
function PushToggle() {
  const [state, setState] = useState<PushState | null>(null);
  const refresh = () => pushState().then(setState, () => setState("unsupported"));
  useEffect(() => { refresh(); }, []);
  const toggle = useAction(() => (state === "on" ? disablePush() : enablePush()), [], refresh);
  if (!state || state === "unsupported") return null;
  if (state === "install") return <p className="muted">Pour recevoir les alertes sur votre iPhone, ajoutez l'application à l'écran d'accueil : bouton Partager, puis « Sur l'écran d'accueil ».</p>;
  if (state === "denied") return <p className="muted">Les notifications sont bloquées sur cet appareil. Vous pouvez les autoriser dans les réglages du navigateur.</p>;
  return <>
    <label className="switch"><span>Notifications sur cet appareil</span><input type="checkbox" role="switch" checked={state === "on"} disabled={toggle.isPending} onChange={() => toggle.mutate(undefined)} /></label>
    <ErrorText error={toggle.error} /></>;
}

const ICONS = { drop: TrendingDown, rise: TrendingUp, event: CalendarDays };
export function FollowPage() {
  const { user } = useApp();
  const follows = useFollows(), inbox = useNotifications();
  const read = useAction((upTo: number) => api("/notifications/read", { body: { upTo } }), []);
  const messages = inbox.data?.notifications ?? [];
  // Lues dès l'ouverture : le repère disparaîtra du menu, mais la page montre encore lesquelles sont nouvelles.
  const latest = inbox.data?.unread ? messages[0]?.id : undefined;
  useEffect(() => { if (latest) read.mutate(latest); }, [latest]);
  if (!user) return <div className="narrow"><h1>Prix suivis</h1><LoginRequired reason="pour suivre des prix et recevoir des alertes" /></div>;
  if (follows.isPending || inbox.isPending) return <Loading />;
  const list = follows.data?.follows ?? [];
  return (
    <>
      <h1>Prix suivis</h1>
      <ErrorText error={follows.error ?? inbox.error} />
      <PushToggle />
      {!!messages.length && <section><h2>Alertes</h2>
        <ul className="list-cards">{messages.slice(0, 20).map((m) => { const Icon = ICONS[m.kind];
          return <li key={m.id}><Link className="alert" to={m.url}><Icon size={24} className={m.kind} aria-hidden />
            <span><strong>{m.title}</strong><span className="muted">{m.body}</span><span className="muted">{!m.read && <b>Nouveau, </b>}{ago(m.createdAt)}</span></span></Link></li>; })}</ul></section>}
      {list.length ? <section><h2>Produits</h2><div className="rows">{list.map((x) => <ProductRow key={x.productId} product={x.product} />)}</div></section>
        : <Empty title="Aucun produit suivi"><p>Ouvrez un produit et touchez « Suivre le prix ». Vous serez prévenu quand il baisse.</p><Link className="btn primary" to="/recherche">Chercher un produit</Link></Empty>}
      <nav className="menu"><Link to="/calendrier"><CalendarDays size={24} aria-hidden />Calendrier des fêtes<ChevronRight className="chevron" size={20} aria-hidden /></Link></nav>
    </>
  );
}

export function EventsPage() {
  const { user } = useApp();
  const f = useFormat();
  const events = useQuery({ queryKey: ["events"], queryFn: () => api<{ events: AppEvent[] }>("/events") });
  const inbox = useNotifications();
  const [login, setLogin] = useState(false);
  const remind = useAction((enabled: boolean) => api("/events/reminders", { body: { enabled } }), ["notifications"]);
  const remove = useAction((id: number) => api(`/admin/events/${id}`, { method: "DELETE" }), ["events"]);
  const today = Date.parse(f.today());
  const when = (e: AppEvent) => {
    const days = Math.round((Date.parse(e.startsOn) - today) / 86_400_000);
    return days < 0 ? "En cours" : days === 0 ? "Aujourd'hui" : days === 1 ? "Demain" : `Dans ${days} jours`;
  };
  return (
    <div className="narrow">
      <h1>Calendrier des fêtes</h1>
      <p className="muted">Les grands moments d'achat de l'année. Comparez vos prix avant, pas la veille.</p>
      <label className="switch"><span>Me prévenir 2 semaines avant</span><input type="checkbox" role="switch" checked={!!user && !!inbox.data?.remindEvents} disabled={remind.isPending || (!!user && !inbox.data)}
        onChange={(e) => (user ? remind.mutate(e.target.checked) : setLogin(true))} /></label>
      <ErrorText error={events.error ?? remind.error ?? remove.error} />
      {events.isPending ? <Loading /> : <ul className="offers">{events.data?.events.map((e) => (
        <li key={e.key}><div><strong>{e.name}</strong><span className="muted">{f.fullDay(e.startsOn)}{e.endsOn && ` au ${f.fullDay(e.endsOn)}`}</span></div>
          <div className="offer-price">{when(e)}{user?.role === "admin" && e.id !== null && <button className="icon-btn" aria-label={`Retirer ${e.name}`} onClick={() => remove.mutate(e.id!)}><Trash2 size={20} /></button>}</div></li>))}</ul>}
      {user?.role === "admin" && <EventForm />}
      {login && !user && <Dialog title="Me prévenir" onClose={() => setLogin(false)}><LoginRequired reason="pour recevoir les rappels" /></Dialog>}
    </div>
  );
}

function EventForm() {
  const empty = { name: "", startsOn: "", endsOn: "" };
  const [form, setForm] = useState(empty);
  const add = useAction(() => api("/admin/events", { body: { ...form, endsOn: form.endsOn || null } }), ["events"], () => setForm(empty));
  return (
    <details className="more"><summary>Ajouter un événement</summary>
      <form className="form" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
        <label>Nom<input required maxLength={80} value={form.name} placeholder="Soldes" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <div className="pair"><label>Début<input required type="date" value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} /></label>
          <label>Fin (facultatif)<input type="date" min={form.startsOn} value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} /></label></div>
        <ErrorText error={add.error} /><button className="btn primary" disabled={add.isPending}>Ajouter</button></form></details>
  );
}
