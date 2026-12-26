import { useQueryClient } from "@tanstack/react-query";
import { Bell, BriefcaseBusiness, CalendarDays, Car, ChevronRight, KeyRound, LogOut, ShieldCheck, Tags, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { api, type User } from "../api";
import { useApp, useFormat } from "../context";
import { useNotifications } from "./Follow";
import { disablePush } from "../push";
import { Dialog, ErrorText, useAction } from "../ui";

export function LoginRequired({ reason }: { reason: string }) {
  return <><p>Connectez-vous {reason}.</p><AuthForm /></>;
}

export function AuthForm() {
  const client = useQueryClient();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [form, setForm] = useState({ email: "", password: "", displayName: "" });
  const go = useAction(() => api<{ user: User }>(`/auth/${mode}`, { body: form }), [], (r) => client.setQueryData(["me"], { user: r.user }));
  const register = mode === "register";
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); go.mutate(undefined); }}>
      <div className="segmented" role="group" aria-label="Compte"><button type="button" aria-pressed={!register} onClick={() => { setMode("login"); go.reset(); }}>J'ai un compte</button><button type="button" aria-pressed={register} onClick={() => { setMode("register"); go.reset(); }}>Créer un compte</button></div>
      {register && <label>Prénom<input required maxLength={60} autoComplete="given-name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>}
      <label>Adresse e-mail<input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
      <label>Mot de passe{register && <span className="muted">10 caractères au moins</span>}<input required type="password" minLength={register ? 10 : undefined} autoComplete={register ? "new-password" : "current-password"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
      <ErrorText error={go.error} />
      <button className="btn primary" disabled={go.isPending}>{register ? "Créer mon compte" : "Se connecter"}</button>
    </form>
  );
}

export function AccountPage() {
  const unread = useNotifications().data?.unread;
  const { user, position, locate, forgetPosition, settings, updateSettings } = useApp();
  const f = useFormat();
  const client = useQueryClient();
  const [cost, setCost] = useState(settings.costPerKm ? String(settings.costPerKm) : "");
  const [geoError, setGeoError] = useState<Error | null>(null);
  const [closing, setClosing] = useState(false);
  const [password, setPassword] = useState("");
  const [changing, setChanging] = useState<"form" | "done" | null>(null);
  const [passwords, setPasswords] = useState({ current: "", password: "" });
  const change = useAction(() => api("/me/password", { body: passwords }), [], () => { setPasswords({ current: "", password: "" }); setChanging("done"); });
  // Sur un appareil partagé, rien du compte précédent ne doit rester en mémoire.
  const signedOut = () => { client.removeQueries({ predicate: (q) => ["lists", "list", "basket", "reviews", "follows", "notifications"].includes(String(q.queryKey[0])) }); client.setQueryData(["me"], { user: null }); };
  const logout = useAction(async () => { await disablePush().catch(() => {}); await api("/auth/logout", { method: "POST" }); }, [], signedOut);
  const remove = useAction(() => api("/me/delete", { body: { password } }), [], () => { setClosing(false); signedOut(); });
  return (
    <div className="narrow">
      <h1>{user ? `Bonjour ${user.displayName}` : "Bienvenue"}</h1>
      {user ? <p className="muted">{user.email}</p> : <><p className="muted">Un compte sert à créer des listes, à les partager, à suivre des prix et à en signaler. La recherche reste libre.</p><AuthForm /></>}
      <div className="menu">
        {user?.role === "admin" && <Link to="/releves"><ShieldCheck size={24} aria-hidden />Prix à vérifier<ChevronRight className="chevron" size={20} aria-hidden /></Link>}
        {user?.role === "admin" && <Link to="/metiers"><Tags size={24} aria-hidden />Métiers et critères<ChevronRight className="chevron" size={20} aria-hidden /></Link>}
        <Link to="/suivi"><Bell size={24} aria-hidden />Prix suivis et alertes{!!unread && <span className="count">{unread}<span className="sr"> nouvelles</span></span>}<ChevronRight className="chevron" size={20} aria-hidden /></Link>
        <Link to="/calendrier"><CalendarDays size={24} aria-hidden />Calendrier des fêtes<ChevronRight className="chevron" size={20} aria-hidden /></Link>
        <Link to="/ma-fiche"><BriefcaseBusiness size={24} aria-hidden />Ma fiche professionnelle<ChevronRight className="chevron" size={20} aria-hidden /></Link>
        <details><summary><Car size={24} aria-hidden />Position et trajets<ChevronRight className="chevron" size={20} aria-hidden /></summary>
          <form className="form" onSubmit={(e) => e.preventDefault()}>
            <p className="muted">Votre position sert à calculer les distances. Elle est arrondie et n'est pas enregistrée.</p>
            {position ? <button type="button" className="btn" onClick={forgetPosition}>Ne plus utiliser ma position</button> : <button type="button" className="btn" onClick={() => locate().then(() => setGeoError(null), setGeoError)}>Utiliser ma position</button>}
            <ErrorText error={geoError} />
            <label>Coût d'un kilomètre ({f.currencyLabel})<input inputMode="decimal" value={cost} placeholder="0" onChange={(e) => { setCost(e.target.value); const v = f.parseMoney(e.target.value); updateSettings({ costPerKm: v && v > 0 ? Math.min(v, 100_000) : 0 }); }} /></label>
          </form></details>
        {user && <><button onClick={() => { change.reset(); setChanging("form"); }}><KeyRound size={24} aria-hidden />Changer mon mot de passe</button>
          <button onClick={() => logout.mutate(undefined)}><LogOut size={24} aria-hidden />Se déconnecter</button>
          <button onClick={() => setClosing(true)}><Trash2 size={24} aria-hidden />Supprimer mon compte</button></>}
      </div>
      <ErrorText error={logout.error} />
      {changing && <Dialog title={changing === "done" ? "Mot de passe changé" : "Changer mon mot de passe"} onClose={() => setChanging(null)}>
        {changing === "done" ? <p>Vos autres appareils ont été déconnectés.</p> : <form className="form" onSubmit={(e) => { e.preventDefault(); change.mutate(undefined); }}>
          <label>Mot de passe actuel<input required type="password" autoComplete="current-password" value={passwords.current} onChange={(e) => setPasswords({ ...passwords, current: e.target.value })} /></label>
          <label>Nouveau mot de passe<span className="muted">10 caractères au moins</span><input required type="password" minLength={10} autoComplete="new-password" value={passwords.password} onChange={(e) => setPasswords({ ...passwords, password: e.target.value })} /></label>
          <ErrorText error={change.error} /><button className="btn primary" disabled={change.isPending}>Changer le mot de passe</button></form>}</Dialog>}
      {closing && <Dialog title="Supprimer votre compte ?" onClose={() => setClosing(false)}><form className="form" onSubmit={(e) => { e.preventDefault(); remove.mutate(undefined); }}>
        <p>Cette action est définitive. Vos listes et votre fiche professionnelle seront effacées. Les prix que vous avez signalés resteront, sans votre nom.</p><label>Mot de passe<input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label><ErrorText error={remove.error} /><button className="btn danger" disabled={remove.isPending}>Supprimer définitivement</button></form></Dialog>}
    </div>
  );
}
