import { useQuery } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { api, type Config, type Unit, type User } from "./api";

interface Settings { area: string; costPerKm: number; maxStores: number }
interface AppContext {
  user: User | null; config: Config; settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  position: { lat: number; lng: number } | null;
  locate: () => Promise<void>;
  forgetPosition: () => void;
  /** Zone et position, à joindre à chaque recherche de prix. */
  place: { area: string; lat?: number; lng?: number };
}
const Context = createContext<AppContext | null>(null);
const KEY = "reglages";

export function AppProvider({ children }: { children: ReactNode }) {
  const config = useQuery({ queryKey: ["config"], queryFn: () => api<Config>("/config"), staleTime: 60_000 });
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<{ user: User | null }>("/me"), staleTime: 60_000 });
  const [saved, setSaved] = useState<Partial<Settings>>(() => {
    try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; }
  });
  // La position reste en mémoire : elle n'est ni enregistrée ni associée au compte.
  const [position, setPosition] = useState<AppContext["position"]>(null);

  const updateSettings = useCallback((patch: Partial<Settings>) => setSaved((s) => {
    const next = { ...s, ...patch };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  }), []);
  const locate = useCallback(() => new Promise<void>((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("Votre appareil ne permet pas la localisation."));
    navigator.geolocation.getCurrentPosition(
      // Trois décimales, soit une centaine de mètres : suffisant pour une distance en voiture.
      (p) => { setPosition({ lat: Number(p.coords.latitude.toFixed(3)), lng: Number(p.coords.longitude.toFixed(3)) }); resolve(); },
      () => reject(new Error("Position indisponible. Autorisez la localisation dans votre navigateur.")),
      { timeout: 15_000, maximumAge: 300_000 },
    );
  }), []);

  const value = useMemo<AppContext | null>(() => {
    if (!config.data || me.isPending) return null;
    const areas = config.data.areas;
    const area = areas.find((a) => a.name === saved.area)?.name ?? areas[0]?.name ?? "Tahiti";
    return {
      user: me.data?.user ?? null, config: config.data, updateSettings, position, locate, forgetPosition: () => setPosition(null),
      settings: { area, costPerKm: saved.costPerKm ?? config.data.region.travelCostPerKm, maxStores: saved.maxStores ?? 2 },
      place: { area, ...position },
    };
  }, [config.data, me.data, me.isPending, saved, position, updateSettings, locate]);

  if (config.error) return (
    <main className="center"><h1>L'application ne répond pas</h1><p>{config.error.message}</p>
      <button className="btn primary" onClick={() => config.refetch()}>Réessayer</button></main>
  );
  if (!value) return <main className="center" aria-busy="true"><p>Chargement…</p></main>;
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useApp() {
  const value = useContext(Context);
  if (!value) throw new Error("useApp hors de AppProvider");
  return value;
}

export function useFormat() {
  const { region } = useApp().config;
  return useMemo(() => {
    const decimals = region.currencyDecimals;
    // « F » est l'écriture usuelle du franc Pacifique en rayon.
    const number = new Intl.NumberFormat("fr-FR", region.currency === "XPF"
      ? { maximumFractionDigits: 0 } : { style: "currency", currency: region.currency });
    const suffix = region.currency === "XPF" ? "\u00a0F" : "";
    const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: region.timezone });
    const dateTime = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: region.timezone });
    const shortDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: region.timezone });
    return {
      money: (minor: number) => number.format(minor / 10 ** decimals) + suffix,
      currencyLabel: region.currency === "XPF" ? "F" : region.currency,
      parseMoney: (input: string) => {
        const value = Number(input.replace(/\s/g, "").replace(",", "."));
        return input.trim() && Number.isFinite(value) ? Math.round(value * 10 ** decimals) : null;
      },
      /** Montant tel qu'on le saisit, sans devise ni espaces. */
      editMoney: (minor: number) => String(minor / 10 ** decimals).replace(".", ","),
      date: (iso: string) => date.format(new Date(iso)),
      shortDate: (iso: string | number) => shortDate.format(new Date(iso)),
      dateTime: (iso: string) => dateTime.format(new Date(iso)),
      // Une date sans heure ne doit pas changer de jour avec le fuseau.
      day: (day: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(day)),
      fullDay: (day: string) => new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(day)).replace(/ 1 /, " 1er "),
      today: () => new Intl.DateTimeFormat("en-CA", { timeZone: region.timezone, dateStyle: "short" }).format(new Date()),
    };
  }, [region]);
}

const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
export function formatPack(quantity: number, unit: Unit): string {
  if (unit === "piece") return `${decimal.format(quantity)}\u00a0pièce${quantity > 1 ? "s" : ""}`;
  if (quantity >= 1000) return `${decimal.format(quantity / 1000)}\u00a0${unit === "g" ? "kg" : "L"}`;
  return `${decimal.format(quantity)}\u00a0${unit}`;
}
export const unitLabel = (unit: Unit) => ({ g: "le kg", ml: "le L", piece: "la pièce" })[unit];
export const formatKm = (km: number) => `${km < 10 ? decimal.format(Math.round(km * 10) / 10) : Math.round(km)}\u00a0km`;

export function ago(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "aujourd'hui";
  if (days === 1) return "hier";
  return `il y a ${days} jours`;
}
