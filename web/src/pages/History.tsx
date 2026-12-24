import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState, type PointerEvent } from "react";
import { api, type HistoryPoint } from "../api";
import { useApp, useFormat } from "../context";
import { ErrorText } from "../ui";

const RANGES = [{ days: 7, label: "7 j" }, { days: 30, label: "30 j" }, { days: 91, label: "3 mois" }, { days: 182, label: "6 mois" }, { days: 365, label: "1 an" }];
const W = 640, H = 240, LEFT = 84, RIGHT = 12, TOP = 12, BOTTOM = 26;
const DAY = 86_400_000;

/** Un magasin en couleur, les autres en gris : la comparaison reste lisible à six courbes ou plus. */
export function PriceHistory({ productId, initialStore }: { productId: number; initialStore?: number }) {
  const { place } = useApp();
  const f = useFormat();
  const [days, setDays] = useState(182);
  const [chosen, setChosen] = useState<number | undefined>(initialStore);
  const [hover, setHover] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const history = useQuery({
    queryKey: ["history", productId, days, place.area],
    queryFn: () => api<{ points: HistoryPoint[] }>(`/products/${productId}/history`, { query: { days, area: place.area } }),
  });

  const view = useMemo(() => {
    const points = history.data?.points ?? [];
    if (!points.length) return null;
    const stores = new Map<number, { name: string; points: (HistoryPoint & { t: number })[] }>();
    for (const p of points) {
      if (!stores.has(p.storeId)) stores.set(p.storeId, { name: p.storeName, points: [] });
      stores.get(p.storeId)!.points.push({ ...p, t: new Date(p.observedAt).getTime() });
    }
    const amounts = points.map((p) => p.amount);
    const min = Math.min(...amounts), max = Math.max(...amounts);
    const step = niceStep((max - min || max * 0.2) / 3);
    const lo = Math.max(0, Math.floor(min / step) * step), hi = Math.ceil((max + step * 0.05) / step) * step;
    const end = Date.now(), start = end - days * DAY;
    const x = (t: number) => LEFT + ((t - start) / (end - start)) * (W - LEFT - RIGHT);
    const y = (a: number) => TOP + (1 - (a - lo) / (hi - lo || 1)) * (H - TOP - BOTTOM);
    return { stores, step, lo, hi, start, end, x, y, ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) };
  }, [history.data, days]);

  const selected = view && (view.stores.has(chosen ?? -1) ? chosen! : [...view.stores.keys()][0]!);
  const focus = view && view.stores.get(selected!)!;
  const nearest = focus && hover !== null ? focus.points.reduce((a, b) => (Math.abs(b.t - hover) < Math.abs(a.t - hover) ? b : a)) : null;
  const move = (e: PointerEvent) => {
    if (!view || !svg.current) return;
    const box = svg.current.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setHover(view.start + ((px - LEFT) / (W - LEFT - RIGHT)) * (view.end - view.start));
  };
  const amounts = focus?.points.map((p) => p.amount) ?? [];

  return (
    <section className="history">
      <div className="section-head"><h2>Évolution du prix</h2>
        <div className="segmented" role="group" aria-label="Période">{RANGES.map((r) => <button key={r.days} aria-pressed={days === r.days} onClick={() => { setDays(r.days); setHover(null); }}>{r.label}</button>)}</div>
      </div>
      <ErrorText error={history.error} />
      {history.isPending ? <div className="skeleton chart-skeleton" /> : !view || !focus ? <p className="muted">Aucun relevé sur cette période.</p> : (
        <>
          <label className="rail"><span className="sr">Magasin mis en avant</span>
            <select className="pill" value={selected!} onChange={(e) => setChosen(Number(e.target.value))}>{[...view.stores].map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}</select></label>
          <div className="chart">
            <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Prix relevés chez ${focus.name}, de ${f.money(Math.min(...amounts))} à ${f.money(Math.max(...amounts))}`}
              onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
              {view.ticks.map((t) => <g key={t}><line x1={LEFT} x2={W - RIGHT} y1={view.y(t)} y2={view.y(t)} className="grid" /><text x={LEFT - 8} y={view.y(t) + 4} textAnchor="end">{f.money(t)}</text></g>)}
              {[0, 1, 2, 3].map((i) => { const t = view.start + (i / 3) * (view.end - view.start);
                return <text key={i} x={view.x(t)} y={H - 6} textAnchor={i === 0 ? "start" : i === 3 ? "end" : "middle"}>{f.shortDate(t)}</text>; })}
              {[...view.stores].filter(([id]) => id !== selected).map(([id, s]) => <path key={id} d={stepPath(s.points, view)} className="line other" />)}
              <path d={stepPath(focus.points, view)} className="line focus" />
              {focus.points.length < 40 && focus.points.map((p) => <circle key={p.t} cx={view.x(p.t)} cy={view.y(p.amount)} r="4" className={p.isPromo ? "dot promo" : "dot"} />)}
              {nearest && <line x1={view.x(nearest.t)} x2={view.x(nearest.t)} y1={TOP} y2={H - BOTTOM} className="cursor" />}
              {nearest && <circle cx={view.x(nearest.t)} cy={view.y(nearest.amount)} r="6" className={nearest.isPromo ? "dot promo" : "dot"} />}
            </svg>
            {nearest && <div className="tooltip" style={{ left: `${Math.min(80, Math.max(20, (view.x(nearest.t) / W) * 100))}%` }}>
              <b>{f.money(nearest.amount)}</b><span>{f.date(nearest.observedAt)}{nearest.isPromo && ", en promotion"}</span></div>}
          </div>
          <div className="legend"><span><i className="key focus" />{focus.name}</span>{view.stores.size > 1 && <span><i className="key other" />Autres magasins</span>}<span><i className="key promo" />Promotion</span></div>
          <dl className="stats">
            <div><dt>Plus bas</dt><dd>{f.money(Math.min(...amounts))}</dd></div><div><dt>Moyenne</dt><dd>{f.money(Math.round(amounts.reduce((a, b) => a + b, 0) / amounts.length))}</dd></div>
            <div><dt>Plus haut</dt><dd>{f.money(Math.max(...amounts))}</dd></div>
          </dl>
          <details className="more"><summary>Voir les relevés de {focus.name}</summary>
            <table><thead><tr><th>Date</th><th className="num">Prix</th><th>Promotion</th></tr></thead>
              <tbody>{[...focus.points].reverse().map((p) => <tr key={p.t}><td>{f.date(p.observedAt)}</td><td className="num">{f.money(p.amount)}</td><td>{p.isPromo ? "Oui" : "Non"}</td></tr>)}</tbody></table>
          </details>
        </>
      )}
    </section>
  );
}

function niceStep(raw: number) {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  return ([1, 2, 5, 10].find((m) => m * power >= raw) ?? 10) * power;
}
/** Tracé en escalier : entre deux relevés on ne connaît que le dernier prix vu, pas une pente. */
function stepPath(points: { t: number; amount: number }[], v: { x: (t: number) => number; y: (a: number) => number }) {
  return points.map((p, i) => (i ? `H${v.x(p.t).toFixed(1)}V${v.y(p.amount).toFixed(1)}` : `M${v.x(p.t).toFixed(1)} ${v.y(p.amount).toFixed(1)}`)).join("");
}
