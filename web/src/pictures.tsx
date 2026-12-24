/** Illustrations libres (Fluent UI Emoji, licence MIT), montrées tant qu'il n'y a pas de vraie photo. */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/œ/gi, "oe").toLowerCase();

// La première règle qui correspond au nom l'emporte : les mots précis viennent avant les mots généraux.
const PRODUCTS: [RegExp, string][] = [
  [/chocolat|cacao/, "chocolate-bar"], [/cereale|muesli/, "bowl-with-spoon"], [/shampo|gel douche|creme solaire/, "lotion-bottle"], [/dentifrice|brosse a dents/, "toothbrush"],
  [/papier toilette|essuie/, "roll-of-paper"], [/vaisselle|eponge/, "sponge"], [/lessive|adoucissant/, "bubbles"], [/savon/, "soap"], [/couche|biberon|infantile/, "baby-bottle"],
  [/poulet|dinde/, "poultry-leg"], [/steak|boeuf|porc|agneau/, "cut-of-meat"], [/burger/, "hamburger"], [/petits pois|haricot/, "pea-pod"],
  [/\bjus\b|nectar/, "beverage-box"], [/\beau\b/, "droplet"], [/huile d.olive|\bolives?\b/, "olive"], [/tournesol/, "sunflower"], [/confiture|fraise/, "strawberry"],
  [/conserve|corned/, "canned-food"], [/thon|poisson|saumon/, "fish"], [/\briz\b/, "cooked-rice"], [/spaghetti|pates/, "spaghetti"], [/farine|\bble\b/, "sheaf-of-rice"],
  [/sucre|bonbon/, "candy"], [/miel/, "honey-pot"], [/cafe|\bthe\b/, "hot-beverage"], [/beurre|margarine/, "butter"], [/yaourt|dessert/, "custard"], [/lait/, "glass-of-milk"],
  [/emmental|fromage/, "cheese-wedge"], [/oeuf/, "egg"], [/baguette/, "baguette-bread"], [/croissant|brioche/, "croissant"], [/\bpain\b/, "bread"],
  [/tomate/, "tomato"], [/banane/, "banana"], [/pomme de terre|pommes de terre/, "potato"], [/pomme/, "red-apple"], [/oignon/, "onion"], [/mangue/, "mango"], [/ananas/, "pineapple"], [/avocat/, "avocado"],
  [/biscuit|gateau/, "cookie"], [/telephone|smartphone/, "mobile-phone"], [/ordinateur/, "laptop"], [/chaussure|basket/, "running-shoe"],
];
const CATEGORIES: Record<string, string> = {
  "fruits-legumes": "red-apple", "viandes-poissons": "cut-of-meat", cremerie: "cheese-wedge", "epicerie-salee": "spaghetti", "epicerie-sucree": "cookie", pain: "croissant",
  boissons: "tropical-drink", surgeles: "snowflake", bebe: "baby-bottle", hygiene: "lotion-bottle", entretien: "sponge", animaux: "dog-face",
  maison: "hammer-and-wrench", "high-tech": "laptop", mode: "t-shirt", auto: "automobile",
};
const TRADES: Record<string, string> = {
  baby: "baby-bottle", boat: "sailboat", book: "books", brick: "brick", briefcase: "briefcase", calculator: "abacus", camera: "camera-with-flash", car: "automobile", chef: "cooking",
  droplet: "droplet", dumbbell: "running-shoe", flower: "tulip", gem: "gem-stone", globe: "globe-with-meridians", graduation: "graduation-cap", hammer: "hammer", heart: "red-heart",
  key: "key", languages: "speech-balloon", laptop: "laptop", map: "world-map", music: "musical-notes", paint: "artist-palette", palm: "palm-tree", party: "party-popper", paw: "dog-face",
  phone: "mobile-phone", ruler: "triangular-ruler", scissors: "scissors", snowflake: "snowflake", sparkles: "sparkles", spray: "soap", tree: "deciduous-tree", truck: "delivery-truck",
  waves: "water-wave", wrench: "wrench", zap: "high-voltage",
};
export const productPicture = (name: string, category: string) => PRODUCTS.find(([words]) => words.test(plain(name)))?.[1] ?? categoryPicture(category);
export const categoryPicture = (slug: string | null) => CATEGORIES[slug ?? ""] ?? "package";
export const tradePicture = (icon: string | null) => TRADES[icon ?? ""] ?? "briefcase";

/** Chaque rayon garde sa couleur de fond partout dans l'application. */
const TONES = ["green", "red", "yellow", "orange", "pink", "sand", "blue", "violet"] as const;
const TONE: Record<string, (typeof TONES)[number]> = {
  "fruits-legumes": "green", "viandes-poissons": "red", cremerie: "yellow", "epicerie-salee": "orange", "epicerie-sucree": "pink", pain: "sand", boissons: "blue", surgeles: "blue",
  bebe: "pink", hygiene: "violet", entretien: "green", animaux: "sand", maison: "orange", "high-tech": "violet", mode: "red", auto: "blue",
};
export const categoryTone = (slug: string | null) => `tone-${TONE[slug ?? ""] ?? "sand"}`;
export const tradeTone = (id: number) => `tone-${TONES[id % TONES.length]}`;

export function Picture({ name, size }: { name: string; size: number }) {
  return <img className="picture" src={`/images/${name}.webp`} width={size} height={size} alt="" decoding="async" />;
}
