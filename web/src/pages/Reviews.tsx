import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type Review } from "../api";
import { useApp, useFormat } from "../context";
import { Empty, ErrorText, Loading, useAction } from "../ui";

export function ReviewsPage() {
  const { user } = useApp();
  const f = useFormat();
  const admin = user?.role === "admin";
  const query = useQuery({ queryKey: ["reviews"], queryFn: () => api<{ reviews: Review[] }>("/admin/reviews"), enabled: admin });
  const decide = useAction((v: { id: number; accept: boolean }) => api(`/admin/reviews/${v.id}`, { body: { accept: v.accept } }), ["reviews", "products", "product", "history", "basket"]);
  if (!admin) return <Empty title="Page réservée à l'équipe"><Link className="btn" to="/">Revenir à l'accueil</Link></Empty>;
  if (query.isPending) return <Loading />;
  return (
    <><h1>Prix à vérifier</h1><p className="muted">Ces prix sont très éloignés des prix connus. Ils restent invisibles tant que vous n'avez pas décidé.</p>
      <ErrorText error={query.error ?? decide.error} />
      {query.data && !query.data.reviews.length && <Empty title="Rien à vérifier" />}
      <ul className="offers">{query.data?.reviews.map((r) => <li key={r.id}>
        <div><Link to={`/produit/${r.productId}`}><strong>{r.productName}</strong></Link><span className="muted">{[r.brand, r.storeName].filter(Boolean).join(", ")}</span><span className="muted">{r.source}, {f.dateTime(r.observedAt)}</span>
          <div className="actions"><button className="btn small primary" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, accept: true })}>Accepter</button><button className="btn small" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, accept: false })}>Refuser</button></div></div>
        <div className="offer-price"><b>{f.money(r.amount)}</b><span className="muted">{r.currentAmount ? `Prix connu ici : ${f.money(r.currentAmount)}` : "Aucun prix connu ici"}</span></div></li>)}</ul></>
  );
}
