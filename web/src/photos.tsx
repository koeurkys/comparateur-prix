import { Apple, Baby, Beef, Car, Cookie, Croissant, CupSoda, Hammer, Milk, Package, PawPrint, Shirt, ShowerHead, Smartphone, Snowflake, SprayCan, Wheat } from "lucide-react";
import credits from "./photo-credits.json";

/** Photos d'illustration libres, montrées tant qu'il n'y a pas de photo du produit lui-même. */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/œ/gi, "oe").toLowerCase();

// La première règle qui correspond au nom l'emporte : les mots précis viennent avant les mots généraux.
const PRODUCTS: [RegExp, string][] = [
  [/chocolat|cacao/, "chocolate"], [/cereale|muesli/, "cereal"], [/dentifrice|brosse a dents/, "toothpaste"], 
  [/lessive|adoucissant/, "laundry"], [/steak|boeuf/, "meat"], [/petits pois/, "peas"],
  [/ananas/, "pineapple"], [/\bjus\b/, "drinks"], [/\beau\b/, "water"], [/tournesol/, "sunflower"], [/huile d.olive|\bolives?\b/, "olive"], [/confiture/, "jam"], [/conserve/, ""],
  [/\briz\b/, "rice"], [/spaghetti|pates/, "pasta"], [/farine/, "flour"], [/sucre/, "sugar"], [/cafe/, "coffee"], [/yaourt/, "yogurt"], [/lait/, "milk"],
  [/emmental|fromage/, "cheese"], [/oeuf/, "egg"], [/\bpain\b/, "bread"], [/tomate/, "tomato"], [/banane/, "banana"], [/pommes? de terre/, "potato"], [/oignon/, "onion"], [/biscuit|gateau/, "cookies"],
];
const CATEGORIES: Record<string, { photo?: string; icon: typeof Apple }> = {
  "fruits-legumes": { photo: "fruit", icon: Apple }, "viandes-poissons": { photo: "meat", icon: Beef }, cremerie: { photo: "cheese", icon: Milk }, "epicerie-salee": { photo: "pasta", icon: Wheat },
  "epicerie-sucree": { photo: "cookies", icon: Cookie }, pain: { photo: "bread", icon: Croissant }, boissons: { photo: "drinks", icon: CupSoda }, surgeles: { icon: Snowflake },
  bebe: { icon: Baby }, hygiene: { photo: "bath", icon: ShowerHead }, entretien: { photo: "laundry", icon: SprayCan }, animaux: { icon: PawPrint },
  maison: { photo: "tools", icon: Hammer }, "high-tech": { icon: Smartphone }, mode: { icon: Shirt }, auto: { icon: Car },
};
const has = (name?: string): name is keyof typeof credits => !!name && name in credits;

/** Photo d'illustration d'un rayon, ou son icône s'il n'y en a pas. */
export function CategoryPhoto({ slug, size = 32 }: { slug: string | null; size?: number }) {
  const { photo, icon: Icon } = CATEGORIES[slug ?? ""] ?? { icon: Package };
  return has(photo) ? <Photo name={photo} /> : <Icon size={size} strokeWidth={1.5} aria-hidden />;
}
/** Photo d'illustration du type de produit. Sans correspondance sûre, l'icône du rayon : jamais la photo d'autre chose. */
export const hasProductPhoto = (name: string) => has(PRODUCTS.find(([words]) => words.test(plain(name)))?.[1]);
export function ProductPhoto({ name, category }: { name: string; category: string }) {
  const photo = PRODUCTS.find(([words]) => words.test(plain(name)))?.[1];
  const Icon = (CATEGORIES[category] ?? { icon: Package }).icon;
  return has(photo) ? <Photo name={photo} /> : <Icon size={40} strokeWidth={1.25} aria-hidden />;
}
export const Photo = ({ name }: { name: keyof typeof credits }) => <img src={`/photos/${name}.webp`} alt="" loading="lazy" decoding="async" />;
