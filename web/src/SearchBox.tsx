import { Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { ScanButton } from "./Scanner";

/** Sur la page de résultats, la recherche suit la saisie et garde les filtres. Ailleurs, elle attend la validation. */
export function SearchBox({ className = "" }: { className?: string }) {
  const live = useLocation().pathname === "/recherche";
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = live ? params.get("q") ?? "" : "";
  const [text, setText] = useState(q);
  const apply = () => setParams((old) => {
    const next = new URLSearchParams(old);
    next.delete("page");
    text.trim() ? next.set("q", text.trim()) : next.delete("q");
    return next;
  }, { replace: true });

  useEffect(() => setText(q), [q, live]);
  useEffect(() => {
    if (!live || text.trim() === q) return;
    const timer = setTimeout(apply, 300);
    return () => clearTimeout(timer);
  }, [text]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    live ? apply() : navigate(`/recherche?q=${encodeURIComponent(text.trim())}`);
  };
  return (
    <form className={`search ${className}`} role="search" onSubmit={submit}>
      <Search size={22} aria-hidden />
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Riz, coiffeur, code-barres…" aria-label="Produit, marque ou code-barres" enterKeyHint="search" />
      <ScanButton />
    </form>
  );
}
