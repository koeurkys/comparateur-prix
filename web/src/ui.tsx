import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Apple, Baby, Beef, Car, Check, CircleHelp, Clock, Croissant, CupSoda, Hammer, Milk, Package, PawPrint, Shirt, Smartphone, ShieldCheck, ShowerHead, Snowflake, SprayCan, TicketX, Wheat, Cookie, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { type Product, type Status } from "./api";
import { ago, formatKm, formatPack, unitLabel, useFormat } from "./context";

export const STATUS: Record<Status, { label: string; short: string; hint: string; icon: typeof Check }> = {
  verified: { label: "Prix vérifié", short: "Vérifié", hint: "Vu depuis 7 jours au plus, par une source fiable ou par plusieurs personnes.", icon: ShieldCheck },
  recent: { label: "Collecté récemment", short: "Relevé", hint: "Vu depuis 14 jours au plus, sans confirmation.", icon: Clock },
  unverified: { label: "Non vérifié", short: "Non vérifié, vu", hint: "Trop ancien ou douteux : le prix en magasin a pu changer.", icon: CircleHelp },
  promo_expired: { label: "Promotion expirée", short: "Promo expirée, vu", hint: "La promotion est terminée. Le prix affiché est le dernier prix normal connu.", icon: TicketX },
};
/** Le statut et l'âge d'un prix vont toujours ensemble : un prix ancien ne passe jamais pour actuel. */
export function Freshness({ price }: { price: Product["prices"][0] }) {
  const { short, hint, icon: Icon } = STATUS[price.status];
  return <span className={`status ${price.status}`} title={hint}><Icon size={14} aria-hidden /><span>{short} {ago(price.lastVerifiedAt)}</span></span>;
}

const ICONS: Record<string, typeof Check> = {
  "fruits-legumes": Apple, "viandes-poissons": Beef, cremerie: Milk, "epicerie-salee": Wheat, "epicerie-sucree": Cookie,
  animaux: PawPrint, maison: Hammer, "high-tech": Smartphone, mode: Shirt, auto: Car,
  pain: Croissant, boissons: CupSoda, surgeles: Snowflake, bebe: Baby, hygiene: ShowerHead, entretien: SprayCan,
};
export function CategoryIcon({ slug, size = 20 }: { slug: string | null; size?: number }) {
  const Icon = ICONS[slug ?? ""] ?? Package;
  return <Icon size={size} aria-hidden />;
}
export function ProductImage({ product, promo }: { product: Product; promo?: Product["prices"][0]["promo"] }) {
  return (
    <div className="product-image">
      {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <CategoryIcon slug={product.category} size={44} />}
      {promo && <span className="promo-badge">{promo.percent ? `−${promo.percent} %` : "Promo"}</span>}
    </div>
  );
}

/** Une carte de résultat : le meilleur prix actuel, où le trouver et de quand il date. */
export function ProductRow({ product }: { product: Product }) {
  const f = useFormat();
  const best = product.prices.find((p) => p.current);
  const last = product.prices[0];
  return (
    <Link to={`/produit/${product.id}`} className="product-row">
      <ProductImage product={product} promo={best?.promo} />
      <strong>{product.name}</strong>
      <span className="muted">{[product.brand, formatPack(product.quantity, product.unit)].filter(Boolean).join(", ")}</span>
      {best ? <>
        <Price price={best} />
        {best.unitPrice !== best.amount && <span className="muted">{f.money(best.unitPrice)} {unitLabel(product.unit)}</span>}
        <span className="muted">{best.storeName}{best.distanceKm !== null && ` à ${formatKm(best.distanceKm)}`}</span>
        <Freshness price={best} />
      </> : last ? <><span className="price old">Dernier prix : {f.money(last.amount)}</span><Freshness price={last} /></>
        : <span className="muted">Pas encore de prix ici</span>}
    </Link>
  );
}

export function Price({ price }: { price: Product["prices"][0] }) {
  const f = useFormat();
  return <span className="price"><b>{f.money(price.amount)}</b>{price.promo?.regularAmount && <span><span className="sr">au lieu de </span><s>{f.money(price.promo.regularAmount)}</s></span>}</span>;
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
