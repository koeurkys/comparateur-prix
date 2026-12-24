export type Status = "verified" | "recent" | "unverified" | "promo_expired";
export interface Price {
  storeId: number; storeName: string; amount: number; unitPrice: number; status: Status; current: boolean;
  promo: { regularAmount: number | null; endsOn: string | null; percent: number | null } | null;
  confidence: number; source: string; collectedAt: string; lastVerifiedAt: string; distanceKm: number | null;
}
export type Unit = "g" | "ml" | "piece";
export interface Product {
  id: number; gtin: string | null; name: string; brand: string; category: string; categoryName: string;
  quantity: number; unit: Unit; imageUrl: string | null; isDemo: boolean; prices: Price[];
}
export interface User { id: string; email: string; displayName: string; role: "user" | "admin" }
export interface Config {
  region: { name: string; currency: string; currencyDecimals: number; timezone: string; travelCostPerKm: number };
  areas: { name: string; stores: number }[]; categories: { slug: string; name: string; products: number }[]; brands: string[]; demo: boolean;
}
export interface Store {
  id: number; name: string; chain: string | null; chainId: number | null; area: string; address: string; lat: number | null; lng: number | null;
  isDemo: boolean; priceCount: number; distanceKm: number | null;
}
export interface Seller {
  key: string; name: string; chainId: number | null; storeId: number | null; stores: number;
  prices: number; promos: number; compared: number; cheapest: number; percent: number | null;
}
export interface SellerComparison { sellers: Seller[]; categories: { slug: string; name: string; percent: number }[] }
export interface HistoryPoint { storeId: number; storeName: string; amount: number; isPromo: boolean; observedAt: string }
export interface ListSummary { id: string; name: string; role: "owner" | "editor"; itemCount: number; checkedCount: number; memberCount: number }
export interface ListItem {
  id: string; productId: number | null; name: string; brand: string | null; packQuantity: number | null; unit: Unit | null;
  category: string | null; quantity: number; checked: boolean;
}
export interface List {
  id: string; name: string; role: "owner" | "editor"; inviteToken: string | null;
  members: { id: string; displayName: string; role: string }[]; items: ListItem[];
}
export interface Basket {
  singleStore: { storeId: number; knownTotal: number; estimatedTotal: number; knownCount: number; estimatedProductIds: number[]; travelCost: number; total: number }[];
  bestStoreId: number | null;
  split: { stores: { storeId: number; productIds: number[]; subtotal: number }[]; itemsTotal: number; travelCost: number; total: number } | null;
  splitSavings: number | null; unpricedProductIds: number[]; travelIncluded: boolean; itemCount: number; freeTextCount: number;
  stores: { id: number; name: string }[]; products: { id: number; name: string; brand: string }[];
}
export interface Review {
  id: number; amount: number; regularAmount: number | null; isPromo: boolean; observedAt: string; reason: string; productId: number;
  productName: string; brand: string; storeName: string; source: string; currentAmount: number | null;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Query = Record<string, string | number | boolean | null | undefined>;
export async function api<T>(path: string, options: { method?: string; body?: unknown; query?: Query } = {}): Promise<T> {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(`/api${path}${search.size ? `?${search}` : ""}`, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers: options.body === undefined ? {} : { "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, "Connexion impossible. Vérifiez votre accès à Internet.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "Un problème est survenu. Réessayez dans un instant.");
  return data as T;
}
