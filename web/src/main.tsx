import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-800.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BriefcaseBusiness, House, ListChecks, MapPinned, Search, UserRound } from "lucide-react";
import { Component, lazy, type ReactNode, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from "react-router";
import { registerSW } from "virtual:pwa-register";
import { ApiError } from "./api";
import { AppProvider, useApp } from "./context";
import { AccountPage } from "./pages/Account";
import { EventsPage, FollowPage, useNotifications } from "./pages/Follow";
import { HomePage } from "./pages/Home";
import { JoinPage, ListPage, ListsPage } from "./pages/Lists";
import { PhotoCreditsPage } from "./pages/PhotoCredits";
import { NewProductPage, ProductPage } from "./pages/Product";
import { MyProviderPage, ProviderPage } from "./pages/Provider";
import { ComparePage, ServicesPage, TradePage } from "./pages/Services";
import { TradesAdminPage } from "./pages/TradesAdmin";
import { SellersPage } from "./pages/Sellers";
import { ReviewsPage } from "./pages/Reviews";
import { SearchPage } from "./pages/Search";
import { SearchBox } from "./SearchBox";
import "./styles.css";
import { Empty, Loading } from "./ui";

// La carte pèse lourd : elle n'est chargée que sur sa page.
const StoresPage = lazy(() => import("./pages/Stores"));

// Après une mise à jour, la page ouverte se recharge : l'ancienne demanderait des images qui n'existent plus.
registerSW({ immediate: true });

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500) } },
});

// Sur ordinateur, le nom du site mène à l'accueil et la recherche est toujours dans l'en-tête.
const NAV = [
  { to: "/", label: "Accueil", icon: House, mobile: true }, { to: "/recherche", label: "Recherche", icon: Search, mobile: true },
  { to: "/services", label: "Services", icon: BriefcaseBusiness }, { to: "/listes", label: "Listes", icon: ListChecks },
  { to: "/magasins", label: "Magasins", icon: MapPinned, desktop: true },
  { to: "/compte", label: "Compte", icon: UserRound },
];

function Shell() {
  const { config, settings, updateSettings } = useApp();
  const { pathname } = useLocation();
  const unread = !!useNotifications().data?.unread;
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <>
      <a className="skip" href="#contenu">Aller au contenu</a>
      <header className="top">
        <div className="top-inner">
          <Link to="/" className="brand">Comparateur de prix</Link>
          <SearchBox />
          <nav aria-label="Navigation principale">
            {NAV.map(({ to, label, icon: Icon, mobile, desktop }) => <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => [isActive && "active", mobile && "mobile", desktop && "desktop"].filter(Boolean).join(" ")}><Icon size={24} aria-hidden />{to === "/compte" && unread && <span className="dot-new"><span className="sr">Nouvelles alertes, </span></span>}<span>{label}</span></NavLink>)}
          </nav>
          {config.areas.length > 1
            ? <label className="area"><span className="sr">Île ou ville</span>
                <select value={settings.area} onChange={(e) => updateSettings({ area: e.target.value })}>{config.areas.map((a) => <option key={a.name}>{a.name}</option>)}</select></label>
            : config.areas[0] && <span className="area">{config.areas[0].name}</span>}
        </div>
      </header>
      {config.demo && <p className="demo" role="note"><b>Démonstration :</b> les noms « Démo » sont fictifs</p>}
      <main id="contenu">
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/recherche" element={<SearchPage />} />
            <Route path="/produit/nouveau" element={<NewProductPage />} />
            <Route path="/produit/:id" element={<ProductPage />} />
            <Route path="/listes" element={<ListsPage />} />
            <Route path="/listes/:id" element={<ListPage />} />
            <Route path="/rejoindre/:token" element={<JoinPage />} />
            <Route path="/magasins" element={<StoresPage />} />
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/services/:slug" element={<TradePage />} />
            <Route path="/services/:slug/comparer" element={<ComparePage />} />
            <Route path="/pro/:id" element={<ProviderPage />} />
            <Route path="/ma-fiche" element={<MyProviderPage />} />
            <Route path="/metiers" element={<TradesAdminPage />} />
            <Route path="/enseignes" element={<SellersPage />} />
            <Route path="/compte" element={<AccountPage />} />
            <Route path="/suivi" element={<FollowPage />} />
            <Route path="/calendrier" element={<EventsPage />} />
            <Route path="/photos-credits" element={<PhotoCreditsPage />} />
            <Route path="/releves" element={<ReviewsPage />} />
            <Route path="*" element={<Empty title="Cette page n'existe pas"><Link className="btn primary" to="/">Revenir à l'accueil</Link></Empty>} />
          </Routes>
        </Suspense>
      </main>
    </>
  );
}

/** Une erreur d'affichage propose de recharger, au lieu de laisser une page blanche. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="center"><h1>Cette page n'a pas pu s'afficher</h1><button className="btn primary" onClick={() => location.reload()}>Recharger</button></main>;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode><ErrorBoundary><QueryClientProvider client={client}><BrowserRouter><AppProvider><Shell /></AppProvider></BrowserRouter></QueryClientProvider></ErrorBoundary></StrictMode>,
);
