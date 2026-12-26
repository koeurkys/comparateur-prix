import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, CircleHelp, Clock, ShieldCheck, TicketX, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { type Product, type Status } from "./api";
import { ago, useFormat } from "./context";
import { ProductPhoto } from "./photos";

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

export function ProductImage({ product, promo, sizes }: { product: Product; sizes?: string; promo?: Product["prices"][0]["promo"] }) {
  return (
    <div className={`product-image${product.imageUrl ? " real" : ""}`}>
      {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <ProductPhoto product={product} sizes={sizes} />}
      {promo && <span className="promo-badge">{promo.percent ? `−${promo.percent} %` : "Promo"}</span>}
    </div>
  );
}

export function Price({ price, from }: { price: Product["prices"][0]; from?: boolean }) {
  const f = useFormat();
  return <span className="price">{from && <small>À partir de</small>}<b>{f.money(price.amount)}</b>{price.promo?.regularAmount && <span><span className="sr">au lieu de </span><s>{f.money(price.promo.regularAmount)}</s></span>}</span>;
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
export function useAction<V, R>(run: (v: V) => Promise<R>, refresh: string[], onDone?: (r: R, v: V) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (result, variables) => {
      await Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] })));
      onDone?.(result, variables);
    },
  });
}
