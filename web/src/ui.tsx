import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Apple, Baby, Beef, Check, CircleHelp, Clock, Croissant, CupSoda, Milk, Package, ShieldCheck, ShowerHead, Snowflake, SprayCan, TicketX, Wheat, Cookie, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { type Product, type Status } from "./api";
import { ago, formatKm, formatPack, unitLabel, useFormat } from "./context";

export const STATUS: Record<Status, { label: string; hint: string; icon: typeof Check }> = {
  verified: { label: "Prix vérifié", hint: "Vu depuis 7 jours au plus, par une source fiable ou par plusieurs personnes.", icon: ShieldCheck },
  recent: { label: "Collecté récemment", hint: "Vu depuis 14 jours au plus, sans confirmation.", icon: Clock },
  unverified: { label: "Non vérifié", hint: "Trop ancien ou douteux : le prix en magasin a pu changer.", icon: CircleHelp },
  promo_expired: { label: "Promotion expirée", hint: "La promotion est terminée. Le prix affiché est le dernier prix normal connu.", icon: TicketX },
};
export function StatusBadge({ status }: { status: Status }) {
  const { label, hint, icon: Icon } = STATUS[status];
  return <span className={`status ${status}`} title={hint}><Icon size={14} aria-hidden />{label}</span>;
}

const ICONS: Record<string, typeof Check> = {
  "fruits-legumes": Apple, "viandes-poissons": Beef, cremerie: Milk, "epicerie-salee": Wheat, "epicerie-sucree": Cookie,
  pain: Croissant, boissons: CupSoda, surgeles: Snowflake, bebe: Baby, hygiene: ShowerHead, entretien: SprayCan,
};
export function CategoryIcon({ slug, size = 20 }: { slug: string | null; size?: number }) {
  const Icon = ICONS[slug ?? ""] ?? Package;
  return <Icon size={size} aria-hidden />;
}
export function ProductImage({ product, large }: { product: Product; large?: boolean }) {
  return (
    <div className={`product-image${large ? " large" : ""}`}>
      {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <CategoryIcon slug={product.category} size={large ? 56 : 30} />}
    </div>
  );
}

/** Une ligne de résultat : le meilleur prix actuel, présenté comme une étiquette de rayon. */
export function ProductRow({ product }: { product: Product }) {
  const f = useFormat();
  const current = product.prices.filter((p) => p.current);
  const best = current[0];
  const last = product.prices[0];
  const highest = current.at(-1);
  return (
    <Link to={`/produit/${product.id}`} className="product-row">
      <ProductImage product={product} />
      <div className="product-info">
        <strong>{product.name}</strong>
        <span className="muted">{[product.brand, formatPack(product.quantity, product.unit)].filter(Boolean).join(", ")}</span>
        {best ? <>
          <span>{best.storeName}{best.distanceKm !== null && <span className="muted"> à {formatKm(best.distanceKm)}</span>}</span>
          <span className="row-meta"><StatusBadge status={best.status} /><span className="muted">{ago(best.lastVerifiedAt)}</span></span>
          {highest && highest.amount > best.amount && <span className="muted">Jusqu'à {f.money(highest.amount)} ailleurs, {current.length} magasins comparés</span>}
        </> : last ? <span className="row-meta"><StatusBadge status={last.status} /><span className="muted">Vu {ago(last.lastVerifiedAt)}</span></span>
          : <span className="muted">Aucun prix relevé ici pour le moment</span>}
      </div>
      {best ? <PriceTag amount={best.amount} unit={`${f.money(best.unitPrice)} ${unitLabel(product.unit)}`} promo={best.promo} />
        : last && <div className="old-price"><span>Dernier prix connu</span><b>{f.money(last.amount)}</b></div>}
    </Link>
  );
}

export function PriceTag({ amount, unit, promo, large }: { amount: number; unit: string; promo?: Product["prices"][0]["promo"]; large?: boolean }) {
  const f = useFormat();
  return (
    <div className={`tag${large ? " large" : ""}`}>
      {promo && <span className="tag-promo">{promo.percent ? `−${promo.percent} %` : "Promo"}</span>}
      <span className="tag-price">{f.money(amount)}</span>
      <span className="tag-unit">{unit}</span>
      {promo?.regularAmount && <span className="tag-unit"><span className="sr">au lieu de </span><s>{f.money(promo.regularAmount)}</s></span>}
    </div>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()} aria-label={title}>
      <div className="dialog-body">
        <header><h2>{title}</h2><button className="icon-btn" onClick={() => ref.current?.close()} aria-label="Fermer"><X size={20} /></button></header>
        {children}
      </div>
    </dialog>
  );
}
export const ErrorText = ({ error }: { error: Error | null | undefined }) => error ? <p className="error" role="alert">{error.message}</p> : null;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h2>{title}</h2>{children}</div>;
export const Loading = () => <div className="skeletons" aria-busy="true" aria-label="Chargement">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</div>;

/** Mutation qui rafraîchit ensuite les données citées. */
export function useAction<V, R>(run: (v: V) => Promise<R>, refresh: string[], onDone?: (r: R) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (result) => {
      await Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] })));
      onDone?.(result);
    },
  });
}
