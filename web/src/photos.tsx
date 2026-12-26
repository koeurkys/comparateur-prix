import { Apple, Baby, Beef, Car, Cookie, Croissant, CupSoda, Hammer, Milk, Package, PawPrint, Shirt, ShowerHead, Smartphone, Snowflake, SprayCan, Wheat } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { Product } from "./api";
import names from "./photo-names.json";
import { photoFor } from "./photo-rules";

const CATEGORIES: Record<string, { photo?: string; icon: typeof Apple }> = {
  "fruits-legumes": { photo: "fruit", icon: Apple }, "viandes-poissons": { photo: "meat", icon: Beef }, cremerie: { photo: "cheese", icon: Milk }, "epicerie-salee": { photo: "pasta", icon: Wheat },
  "epicerie-sucree": { photo: "cookies", icon: Cookie }, pain: { photo: "bread", icon: Croissant }, boissons: { photo: "drinks", icon: CupSoda }, surgeles: { icon: Snowflake },
  bebe: { icon: Baby }, hygiene: { photo: "perfume", icon: ShowerHead }, entretien: { photo: "laundry", icon: SprayCan }, animaux: { icon: PawPrint },
  maison: { photo: "tools", icon: Hammer }, "high-tech": { photo: "laptop", icon: Smartphone }, mode: { icon: Shirt }, auto: { icon: Car },
};
/** Photo d'illustration d'un rayon, ou son icône s'il n'y en a pas. */
export function CategoryPhoto({ slug, size = 32 }: { slug: string | null; size?: number }) {
  const { photo, icon: Icon } = CATEGORIES[slug ?? ""] ?? { icon: Package };
  return photo && names.includes(photo) ? <Photo name={photo} sizes="100px" /> : <Icon size={size} strokeWidth={1.5} aria-hidden />;
}
/** Photo du modèle ou du type de produit. Sans correspondance sûre, l'icône du rayon : jamais la photo d'autre chose. */
export function ProductPhoto({ product, sizes }: { product: Product; sizes?: string }) {
  const photo = photoFor(product);
  const Icon = (CATEGORIES[product.category] ?? { icon: Package }).icon;
  return photo ? <Photo name={photo.name} sizes={sizes} /> : <Icon size={40} strokeWidth={1.25} aria-hidden />;
}
/** La version réduite suffit aux vignettes : sur un réseau lent, elles s'affichent bien plus vite. */
export const Photo = ({ name, sizes = "(max-width: 700px) 45vw, 220px" }: { name: string; sizes?: string }) =>
  <img src={`/photos/${name}.webp`} srcSet={`/photos/petites/${name}.webp 400w, /photos/${name}.webp 640w`} sizes={sizes} alt="" loading="lazy" decoding="async" />;

interface Credit { page: string; license: string; licenseUrl: string; author?: string }
export const useCredits = () => useQuery({ queryKey: ["photo-credits"], staleTime: Infinity, queryFn: async (): Promise<Record<string, Credit>> => (await fetch("/photos/credits.json")).json() });
export const CreditLine = ({ credit }: { credit: Credit }) => <><a href={credit.page} target="_blank" rel="noreferrer">{credit.author || "Wikimedia Commons"}</a>, <a href={credit.licenseUrl} target="_blank" rel="noreferrer">{credit.license}</a></>;

/** Sous la photo d'une fiche : ce qu'elle montre vraiment, et son auteur. */
export function PhotoCaption({ product }: { product: Product }) {
  const photo = photoFor(product);
  const credit = useCredits().data?.[photo?.name ?? ""];
  if (!photo || product.imageUrl) return null;
  return <figcaption className="muted">{photo.exact ? "Photo du même modèle, la couleur et l'état peuvent différer." : "Photo d'illustration."}{credit?.author && <> <CreditLine credit={credit} /></>}</figcaption>;
}
