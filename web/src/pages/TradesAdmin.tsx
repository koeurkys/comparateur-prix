import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api, type Criterion, type Trade } from "../api";
import { useApp } from "../context";
import { Empty, ErrorText, Loading, useAction } from "../ui";

const REFRESH = ["admin-trades", "trades", "trade", "criteria", "provider"];

export function TradesAdminPage() {
  const admin = useApp().user?.role === "admin";
  const query = useQuery({ queryKey: ["admin-trades"], queryFn: () => api<{ trades: Trade[]; criteria: (Criterion & { tradeId: number })[] }>("/admin/trades"), enabled: admin });
  const [selected, setSelected] = useState("");
  const [trade, setTrade] = useState({ name: "", familyId: "" });
  const [criterion, setCriterion] = useState({ name: "", options: "" });
  const approve = useAction((id: number) => api(`/admin/trades/${id}/approve`, { method: "POST" }), REFRESH);
  const remove = useAction((path: string) => api(path, { method: "DELETE" }), REFRESH, () => {});
  const addTrade = useAction(() => trade.familyId ? api("/trades", { body: { name: trade.name, familyId: Number(trade.familyId) } }) : api("/admin/families", { body: { name: trade.name } }), REFRESH, () => setTrade({ ...trade, name: "" }));
  const addCriterion = useAction(() => {
    const options = criterion.options.split(",").map((o) => o.trim()).filter(Boolean);
    return api(`/admin/trades/${selected}/criteria`, { body: { name: criterion.name, kind: options.length ? "choice" : "yes_no", options } });
  }, REFRESH, () => setCriterion({ name: "", options: "" }));
  if (!admin) return <Empty title="Page réservée à l'équipe"><Link className="btn" to="/">Revenir à l'accueil</Link></Empty>;
  if (query.isPending) return <Loading />;
  if (query.error) return <ErrorText error={query.error} />;
  const { trades, criteria } = query.data;
  const families = trades.filter((t) => !t.familyId), pending = trades.filter((t) => !t.approved);
  const current = trades.find((t) => String(t.id) === selected);
  return (
    <div className="narrow">
      <h1>Métiers et critères</h1>
      {pending.length > 0 && <section><h2>Métiers proposés</h2><ErrorText error={approve.error} /><ul className="offers">{pending.map((t) => <li key={t.id}><div><strong>{t.name}</strong><span className="muted">{t.familyName}</span>
        <div className="actions"><button className="btn small primary" onClick={() => approve.mutate(t.id)}>Accepter</button><button className="btn small" onClick={() => remove.mutate(`/admin/trades/${t.id}`)}>Supprimer</button></div></div></li>)}</ul></section>}
      <section><h2>Ajouter un métier</h2>
        <form className="form" onSubmit={(e) => { e.preventDefault(); addTrade.mutate(undefined); }}>
          <label>Nom<input required maxLength={60} value={trade.name} onChange={(e) => setTrade({ ...trade, name: e.target.value })} /></label>
          <label>Famille<select value={trade.familyId} onChange={(e) => setTrade({ ...trade, familyId: e.target.value })}><option value="">Créer une nouvelle famille</option>{families.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <ErrorText error={addTrade.error} /><button className="btn primary" disabled={addTrade.isPending}>Ajouter</button></form></section>
      <section><h2>Critères de comparaison</h2>
        <label>Métier ou famille<select value={selected} onChange={(e) => setSelected(e.target.value)}><option value="">Choisir…</option>
          {families.map((x) => <optgroup key={x.id} label={x.name}><option value={x.id}>Toute la famille</option>{trades.filter((t) => t.familyId === x.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}</select></label>
        <ErrorText error={remove.error} />
        {current && <>
          <ul className="offers">{criteria.filter((c) => c.tradeId === current.id || c.tradeId === current.familyId).map((c) => <li key={c.id}><div><strong>{c.name}</strong><span className="muted">{c.kind === "yes_no" ? "Oui ou non" : c.options.join(", ")}{c.tradeId !== current.id && ". Vient de la famille."}</span></div>
            {c.tradeId === current.id && <button className="icon-btn" aria-label={`Supprimer ${c.name}`} onClick={() => remove.mutate(`/admin/criteria/${c.id}`)}><Trash2 size={18} /></button>}</li>)}</ul>
          <form className="form" onSubmit={(e) => { e.preventDefault(); addCriterion.mutate(undefined); }}>
            <label>Nouveau critère<input required maxLength={60} value={criterion.name} onChange={(e) => setCriterion({ ...criterion, name: e.target.value })} /></label>
            <label>Choix possibles<span className="muted">Séparés par des virgules. Laissez vide pour un critère oui ou non.</span><input value={criterion.options} onChange={(e) => setCriterion({ ...criterion, options: e.target.value })} /></label>
            <ErrorText error={addCriterion.error} /><button className="btn primary" disabled={addCriterion.isPending}>Ajouter le critère</button></form></>}
      </section>
    </div>
  );
}
