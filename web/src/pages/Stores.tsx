import { useQuery } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { LocateFixed, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api, type Store } from "../api";
import { formatKm, useApp } from "../context";
import { Dialog, Empty, ErrorText, Loading, useAction } from "../ui";

export default function StoresPage() {
  const { user, place, position, locate } = useApp();
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [geoError, setGeoError] = useState<Error | null>(null);
  const query = useQuery({ queryKey: ["stores", place], queryFn: () => api<{ stores: Store[] }>("/stores", { query: place }) });
  const stores = [...(query.data?.stores ?? [])].sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.name.localeCompare(b.name));
  return (
    <>
      <div className="section-head"><h1>Magasins à {place.area}</h1><div className="actions">
        {!position && <button className="btn" onClick={() => locate().then(() => setGeoError(null), setGeoError)}><LocateFixed size={18} aria-hidden />Autour de moi</button>}
        {user?.role === "admin" && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} aria-hidden />Ajouter un magasin</button>}</div></div>
      <ErrorText error={geoError ?? query.error} />
      {query.isPending ? <Loading /> : !stores.length ? <Empty title="Aucun magasin pour le moment"><p>L'équipe ajoute les magasins depuis cette page.</p></Empty> : (
        <div className="map-layout">
          <StoreMap stores={stores} position={position} selected={selected} onSelect={setSelected} />
          <ul className="offers">{stores.map((s) => <li key={s.id} className={s.id === selected ? "selected" : ""}>
            <div><button className="link" disabled={s.lat === null} onClick={() => setSelected(s.id)}><strong>{s.name}</strong></button><span className="muted">{s.address || s.area}</span><Link to={`/recherche?storeId=${s.id}`}>{s.priceCount ? `Voir ses ${s.priceCount} prix` : "Aucun prix relevé"}</Link></div>
            {s.distanceKm !== null && <div className="offer-price"><b>{formatKm(s.distanceKm)}</b><span className="muted">à vol d'oiseau</span></div>}</li>)}</ul>
        </div>)}
      {adding && <StoreDialog area={place.area} onClose={() => setAdding(false)} />}
    </>
  );
}

function StoreMap({ stores, position, selected, onSelect }: { stores: Store[]; position: { lat: number; lng: number } | null; selected: number | null; onSelect: (id: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef(L.layerGroup());
  const fitted = useRef("");
  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© contributeurs <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
    layer.current.addTo(m);
    map.current = m;
    return () => { m.remove(); map.current = null; fitted.current = ""; };
  }, []);
  useEffect(() => {
    layer.current.clearLayers();
    const located = stores.filter((s) => s.lat !== null && s.lng !== null);
    for (const s of located) {
      // Le nom est posé comme texte : un nom de magasin ne peut pas injecter de HTML.
      const label = document.createElement("span");
      label.textContent = s.name;
      L.marker([s.lat!, s.lng!], { title: s.name, alt: s.name, icon: L.divIcon({ className: `pin${s.id === selected ? " on" : ""}`, iconSize: [26, 26] }) })
        .bindTooltip(label).on("click", () => onSelect(s.id)).addTo(layer.current);
    }
    if (position) L.circleMarker([position.lat, position.lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#0a6c80", fillOpacity: 1 }).bindTooltip("Vous êtes ici").addTo(layer.current);
    const points = [...located.map((s) => [s.lat!, s.lng!] as [number, number]), ...(position ? [[position.lat, position.lng] as [number, number]] : [])];
    const key = JSON.stringify(points);
    if (points.length && fitted.current !== key) { map.current?.fitBounds(points, { padding: [36, 36], maxZoom: 14 }); fitted.current = key; }
    const target = located.find((s) => s.id === selected);
    if (target) map.current?.setView([target.lat!, target.lng!], Math.max(13, map.current.getZoom()));
  }, [stores.map((s) => s.id).join(), position, selected]);
  return <div ref={box} className="map" role="region" aria-label="Carte des magasins" />;
}

function StoreDialog({ area, onClose }: { area: string; onClose: () => void }) {
  const [form, setForm] = useState({ name: "", chain: "", area, address: "", coordinates: "" });
  const change = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const save = useAction(async () => {
    const point = form.coordinates.trim() ? form.coordinates.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/) : null;
    if (form.coordinates.trim() && !point) throw new Error("Écrivez les coordonnées ainsi : -17.5390, -149.5665");
    return api("/stores", { body: { name: form.name, chain: form.chain, area: form.area, address: form.address, lat: point ? Number(point[1]) : null, lng: point ? Number(point[2]) : null } });
  }, ["stores", "config"], onClose);
  return (
    <Dialog title="Ajouter un magasin" onClose={onClose}><form className="form" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      <label>Nom du magasin<input required maxLength={80} value={form.name} onChange={change("name")} /></label>
      <label>Enseigne (facultatif)<input maxLength={80} value={form.chain} onChange={change("chain")} /></label>
      <label>Île ou ville<input required maxLength={80} value={form.area} onChange={change("area")} /></label>
      <label>Adresse<input maxLength={200} value={form.address} onChange={change("address")} /></label>
      <label>Coordonnées (facultatif)<span className="muted">Latitude, longitude. Sur Google Maps, un appui long sur le magasin les affiche.</span><input value={form.coordinates} onChange={change("coordinates")} placeholder="-17.5390, -149.5665" /></label>
      <ErrorText error={save.error} /><button className="btn primary" disabled={save.isPending}>Ajouter le magasin</button></form></Dialog>
  );
}
