const same = (a = "", b = "") => a.toLowerCase() === b.toLowerCase();

/** Partie commune des noms : « Fond de teint - 130 rose » et « Fond de teint - 210 doré » donnent « Fond de teint ». */
export function commonName(names: string[]): string {
  const first = names[0] ?? "";
  if (names.length < 2) return first;
  let end = 0;
  while (end < first.length && names.every((n) => same(n[end], first[end]))) end++;
  // Un mot coupé en deux ne compte pas.
  if (names.some((n) => /[\p{L}\d]/u.test(n[end] ?? ""))) while (end > 0 && /[\p{L}\d]/u.test(first[end - 1]!)) end--;
  let name = first.slice(0, end);
  const open = name.lastIndexOf("(");
  if (open > name.lastIndexOf(")")) {
    // On garde les précisions communes en entier : « iPhone 7 (occasion, 128 Go…) » donne « iPhone 7 (occasion) ».
    const details = name.slice(open + 1).split(",").slice(0, -1).join(",").trim();
    name = name.slice(0, open).trim() + (details ? ` (${details})` : "");
  }
  name = name.replace(/[\s,;:/–-]+$/u, "");
  return name.length >= 3 ? name : first;
}

/** Ce qui distingue une déclinaison des autres : « 130 rose », « 128 Go, Noir ». */
export function variantLabel(name: string, common: string): string {
  const base = common.replace(/\)$/, "");
  const rest = name.toLowerCase().startsWith(base.toLowerCase()) ? name.slice(base.length) : name;
  const label = rest.replace(/^[\s,;:/(–-]+/u, "");
  // Une référence écrite avec des tirets se lit mieux avec des espaces.
  const unmatched = label.split(")").length > label.split("(").length;
  return (unmatched ? label.replace(/\)$/, "") : label).replace(/^\S+$/, (s) => s.replace(/-/g, " ")) || name;
}

interface Item { id: number; name: string; family: string | null; prices: { amount: number; current: boolean }[] }
export interface Variants { count: number; name: string; /** Les prix diffèrent : celui affiché est le plus bas. */ from: boolean }

/** Réunit les déclinaisons d'un même article, à la place de la première, avec la moins chère pour les représenter. */
export function groupVariants<T extends Item>(products: T[]): (T & { variants: Variants | null })[] {
  const families = new Map<string, T[]>();
  for (const p of products) if (p.family) families.set(p.family, [...(families.get(p.family) ?? []), p]);
  const amount = (p: T) => p.prices.find((x) => x.current)?.amount ?? Infinity;
  const seen = new Set<string>();
  return products.flatMap((p): (T & { variants: Variants | null })[] => {
    const members = p.family ? families.get(p.family)! : [p];
    if (members.length < 2) return [{ ...p, variants: null }];
    if (seen.has(p.family!)) return [];
    seen.add(p.family!);
    const cheapest = members.reduce((a, b) => (amount(b) < amount(a) ? b : a));
    return [{ ...cheapest, variants: { count: members.length, name: commonName(members.map((m) => m.name)), from: members.some((m) => amount(m) !== amount(cheapest)) } }];
  });
}
