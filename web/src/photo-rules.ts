import type { Product } from "./api.js";
import available from "./photo-names.json" with { type: "json" };

/**
 * Quelle photo montrer pour un produit qui n'a pas la sienne. La première règle qui correspond au nom l'emporte :
 * les mots précis viennent avant les mots généraux. « a|b » veut dire b si la photo a manque.
 * Sans photo, c'est l'icône du rayon : mieux vaut rien que la photo d'autre chose.
 */
type Rule = [RegExp, string];
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/œ/gi, "oe").toLowerCase();

/** Appareils reconnus à leur modèle : la photo montre ce modèle, parfois dans une autre couleur. */
const ACCESSORY = /coque|housse|verre trempe|charge(ur|ment)|cable|sacoche|support|accessoire|\bcode\b|deverrouill/;
const MODELS: Rule[] = [
  [/iphone 6s plus/, "iphone-6s-plus"], [/iphone 7 plus/, "iphone-7-plus"], [/iphone 7\b/, "iphone-7"], [/iphone 8 plus/, "iphone-8-plus"], [/iphone 8\b/, "iphone-8"],
  [/iphone se 2020/, "iphone-se-2"], [/iphone xs max/, "iphone-xs-max"], [/iphone xs\b/, "iphone-xs"], [/iphone xr/, "iphone-xr"], [/iphone x\b/, "iphone-x"], [/iphone air/, "iphone-air"],
  ...["11", "12", "13", "14", "15", "16", "17"].flatMap((n): Rule[] => [["pro max", "pro-max"], ["pro", "pro"], ["plus", "plus"], ["mini", "mini"]].map(([w, k]): Rule => [new RegExp(`iphone ${n} ${w}\\b`), `iphone-${n}-${k}`])
    .concat([[new RegExp(`iphone ${n}(?! (pro|plus|mini|e\\b))\\b`), `iphone-${n}`]])),
  [/galaxy note ?9/, "galaxy-note-9"], [/galaxy s25 ultra/, "galaxy-s25-ultra"], [/galaxy s25 fe/, "galaxy-s25-fe"], [/galaxy s25\b/, "galaxy-s25"], [/galaxy s23\b(?! ?(\+|plus|ultra|fe))/, "galaxy-s23"],
  [/galaxy s20 ?fe/, "galaxy-s20-fe"], [/galaxy s20\b(?! ?(\+|plus|ultra))/, "galaxy-s20"], [/galaxy s10e/, "galaxy-s10e"], [/galaxy s10 ?(\+|plus)/, "galaxy-s10-plus"], [/galaxy s10\b/, "galaxy-s10"],
  [/galaxy s9 ?(\+|plus)/, "galaxy-s9-plus"], [/galaxy s9\b/, "galaxy-s9"], [/galaxy s7\b(?! edge)/, "galaxy-s7"],
  ...["07", "17", "26", "34", "36", "56", "70"].map((n): Rule => [new RegExp(`galaxy a${n}\\b`), `galaxy-a${n}`]),
  [/buds live/, "galaxy-buds-live"], [/galaxy watch active/, "galaxy-watch-active"], [/tab s2\b/, "galaxy-tab-s2"], [/tab s4\b/, "galaxy-tab-s4"], [/tab s11\b/, "galaxy-tab-s11"], [/tab a11\b/, "galaxy-tab-a11"],
  [/ipad 10,9/, "ipad-10"], [/ipad 8\b/, "ipad-8"], [/ipad 6\b/, "ipad-6"], [/ipad air 4/, "ipad-air-4"], [/ipad air 2/, "ipad-air-2"], [/apple watch serie 6/, "apple-watch-6"], [/magic trackpad/, "magic-trackpad-2"],
  [/lumia 550/, "lumia-550"], [/oppo a9 2020/, "oppo-a9"], [/oppo find x2 lite/, "oppo-find-x2-lite"], [/xiaomi 12\b/, "xiaomi-12"], [/redmi note 10 5g/, "redmi-note-10"], [/redmi note 11 4g/, "redmi-note-11"],
  [/macbook air 13" 2015/, "macbook-air-2015"], [/macbook pro.*(touchbar|2016|2017)/, "macbook-pro-touch-bar"], [/mavic pro/, "dji-mavic-pro"], [/osmo pocket 2/, "dji-pocket-2"], [/phantom 3/, "dji-phantom-3"], [/dji mini 3/, "dji-mini-3"],
  [/hero max/, "gopro-max"], [/google home/, "google-home"], [/boombox/, "jbl-boombox"], [/partybox/, "jbl-partybox"], [/beoplay h95/, "beoplay-h95"],
  [/^sony playstation 4 pro/, "ps4-pro"], [/^sony playstation 4 slim/, "ps4-slim"], [/^sony playstation 4/, "ps4"], [/^xbox one s\b/, "xbox-one-s"], [/^xbox one \(/, "xbox-one"],
];

const GROCERY: Rule[] = [
  // Fruits et légumes
  [/feuilles? de (combawa|kaffir)/, "limeleaf"], [/fafa|feuilles? de taro/, "taroleaf"], [/avocat/, "avocado"], [/baby bok|\bpota\b/, "bokchoy"], [/bananes?.*(verte|rio)/, "greenbanana"], [/pates? de fruits?/, "candy"],
  [/basilic/, "basil"], [/farine/, "flour"], [/kombucha/, "kombucha"], [/rhum/, ""], [/confiture/, "jam"], [/limonade/, "lemonade"], [/infusion|rooibos|\bthe\b/, "tea"], [/\bmate\b/, "mate"], [/sirop/, "syrup"], [/biere|hoa (ipa|marama|tea|toru)|pack de 6 (ipa|marama|tea|toru)/, "beer"], [/hydromel/, "mead"],
  [/tartiner/, "spread"], [/ananas sech|fruits secs/, "driedfruit"], [/douceur|bonbon/, ""], [/chips de|chips loc|mix de chips/, "chips"],
  [/carambole/, "carambola"], [/citronnelle/, "lemongrass"], [/^citrons?\b/, "lemon"], [/\bcoco vert/, "greencoconut"], [/noix de coco/, "coconut"], [/combawa/, "combava"], [/concombre/, "cucumber"], [/graines? de coriandre/, "corianderseed"], [/coriandre/, "coriander"],
  [/corossol/, "soursop"], [/gombo|okra/, "okra"], [/roquette/, "arugula"], [/laitue|salade/, "lettuce"], [/manioc/, "cassava"], [/oignons? verts?/, "greenonion"], [/papaye/, "papaya"], [/romarin/, "rosemary"], [/\btaro\b/, "taro"], [/\buru\b/, "breadfruit"], [/vi tahiti|cythere/, "ambarella"],
  // Épicerie
  [/fettucine/, "fettuccine|pasta"], [/fusilli|torti|spirale/, "fusilli|pasta"], [/penne/, "penne|pasta"], [/macaroni/, "macaroni|pasta"], [/spaghetti/, "spaghetti|pasta"],
  [/tofu/, "tofu"], [/puree.*(amande|sesame)|tahin/, "tahini"], [/poudre d.amande/, "almondflour"], [/\bamande\b/, "almonds"], [/anis etoile|badiane/, "staranise"], [/genievre/, "juniper"], [/bouillon/, ""], [/cannelle en baton/, "cinnamonstick"], [/cannelle/, "cinnamon"], [/cardamome fruit/, "cardamom|spices"], [/girofle/, "clove"], [/cumin/, "cumin"],
  [/cardamome|cajun|garam|epices/, "spices"], [/cerneaux|\bnoix\b$/, "walnuts"], [/chou .*ferment/, "sauerkraut"], [/avoine/, "oats"], [/chia/, "chia"], [/graines? de courge/, "pumpkinseed"], [/graines? de fenouil/, "fennelseed"], [/pavot/, "poppyseed"], [/graines? de tournesol/, "sunflowerseed"],
  [/haricots? noir/, "blackbeans"], [/haricots? rouge/, "redbeans"], [/lentilles? corail/, "redlentils"], [/lentilles? verte/, "greenlentils"], [/lentilles? brune/, "brownlentils"], [/^lin\b/, "flax"], [/cranberry|canneberge/, "cranberryjuice"], [/macadamia/, "macadamia"], [/fines herbes|origan|thym/, "driedherbs"],
  [/noisette/, "hazelnut"], [/cajou/, "cashew"], [/pecan/, "pecan"], [/pignon/, "pinenut"], [/pois casse/, "splitpeas"], [/quinoa/, "quinoa"], [/sel rose/, "pinksalt"], [/semoule/, "semolina"], [/sesame blanc/, "sesame"], [/tapioca/, "tapioca"],
  [/abricot/, "driedapricot"], [/amidon/, "cornstarch"], [/ballotin/, "chocbox"], [/pepites/, "chocchips|chocolate"], [/cacao/, "cocoa"], [/dattes?/, "dates"], [/figues/, "driedfig"], [/gingembre/, "ginger"], [/guimauve/, "marshmallow"], [/nougat/, "nougat"], [/raisins secs/, "raisins"], [/sucre glace/, "icingsugar"], [/tablette pua/, ""],
];
const BREAD: Rule[] = [
  [/cocotine/, "bun"], [/babka/, "babka"], [/cookie/, "chipcookies"], [/madeleine/, "madeleine"], [/brioche/, "brioche"], [/tarte/, "sugartart"], [/burger/, "burgerbun|bun"], [/baguette/, "baguette|bread"], [/complet|integral|campagne/, "wholebread"], [/\bpain\b/, "bread"],
];
const BASICS: Rule[] = [
  [/cereale|muesli/, "cereal"], [/chocolat/, "chocolate"], [/steak|boeuf/, "meat"], [/petits pois/, "peas"], [/ananas/, "pineapple"], [/\bjus\b/, "drinks"], [/\beau\b/, "water"], [/tournesol/, "sunflower"], [/huile d.olive|\bolives?\b/, "olive"], [/conserve/, ""],
  [/\briz\b/, "rice"], [/pates/, "pasta"], [/sucre/, "sugar"], [/cafe/, "coffee"], [/yaourt/, "yogurt"], [/lait/, "milk"], [/emmental|fromage/, "cheese"], [/oeuf/, "egg"], [/\bpain\b/, "bread"], [/tomate/, "tomato"], [/banane/, "banana"], [/pommes? de terre/, "potato"], [/oignon/, "onion"], [/biscuit|gateau/, "cookies"],
];
/** Rayons où les mots n'ont pas le même sens qu'en épicerie : une « eau de parfum » n'est pas une bouteille d'eau. */
const BY_AISLE: Record<string, Rule[]> = {
  pain: BREAD,
  entretien: [[/savon|cake vaisselle/, "soap"], [/desinfectant|nettoyant|vaisselle/, "cleaning"], [/lessive/, "laundry"]],
  maison: [[/paille/, "bamboostraw"], [/rasoir/, ""], [/bouteille en verre/, "glassbottle"], [/./, ""]],
  autres: [[/solutions|famille|zenfants|urgence|zero/, "books"], [/coffret/, "gift"], [/cassis/, "currant"], [/camomille/, "chamomile"], [/ortie/, "nettle"], [/sauge/, "sage"], [/./, ""]],
  hygiene: [
    [/dentifrice|brosse a dents/, "toothpaste"], [/coffret|cadeau|calendrier/, "gift"], [/bougie/, "candle"], [/diffuseur/, "diffuser"], [/huiles? essentielle/, "essentialoil"], [/pinceau/, "makeup"], [/shampoing solide/, "shampoobar"], [/shampoing/, "shampoo"],
    [/deodorant/, "deodorant"], [/brume/, "bodymist"], [/fond de teint/, "foundation|makeup"], [/mascara/, "mascara|makeup"], [/vernis/, "nailpolish"], [/rouge a levres|gloss/, "lipstick|makeup"], [/eyeliner|fard|poudre|palette|crayon|ombre a paup|brow/, "makeup"],
    [/savon de marseille/, "marseille"], [/^savon/, "soap"], [/creme(?!.*nettoy)|karite|baume(?!.*huile)|beurre|chantilly|masque|gommage/, "cream"], [/lait corps|lotion/, "lotion"], [/gel (douche|lavant)|huile de douche|\bdouche\b/, "showergel|bath"], [/douche|gommage|exfoliant|lavant/, "bath"],
    [/parfum\b|cologne|toilette/, "perfume"],
  ],
  "high-tech": [
    [/coque/, "phonecase"], [/verre trempe/, ""], [/cable hdmi/, "hdmi"], [/cable de reseau/, "ethernet"], [/cable lightning/, "lightningcable|usbcable"], [/cable/, "usbcable"], [/dock|voiture/, ""], [/chargeur|bloc usb/, "charger"], [/cle usb/, "usbstick"], [/\bcarte sd/, "sdcard"], [/souris/, "mouse"], [/balance (de|haute)/, "scale"], [/moniteur/, "monitor"], [/aspirateur robot/, "robotvacuum"],
    [/ethylometre/, "breathalyzer"], [/purificateur d.air/, "airpurifier"], [/ordinateur de plongee/, "divecomputer"], [/pointeur laser/, "laserpointer"], [/drone/, "drone"],
    [/housse|sacoche|support|pack d.accessoires|\bcartes?\b|\bcode\b|abonnement|haut-parleur|enceinte|drone|karma|tritton/, ""],
    [/ecouteur|\bbuds\b/, "earphones"], [/casque/, "headphones"], [/watch\b/, "watch"], [/\bipad\b|galaxy tab|samsung tab/, "tablet"],
    [/iphone|galaxy (a|s|note)|xiaomi|redmi|\boppo\b|nokia|\bwiko\b|konrow/, "phone"], [/macbook|laptop|ideapad|thinkbook|ordinateur portable/, "laptop"],
    // Un jeu montre la manette de sa console : sa jaquette n'est pas libre de droits.
    [/xbox/, "xbox-controller"], [/\bps5\b/, "ps5-controller"], [/\bps4\b/, "controller"], [/switch\b/, "switch-controller"], [/manette/, "controller"],
  ],
};
/** Plusieurs photos pour les articles les plus nombreux : une page de parfums ne répète pas la même image. */
const OTHERS: Record<string, string[]> = { perfume: ["perfume2", "perfume3", "perfume4", "perfume5", "perfume6"], phone: ["phone2"], headphones: ["headphones2"], watch: ["watch2", "watch3"], soap: ["soap2"], tea: ["tea2"] };

const names = new Set(available);
const match = (rules: Rule[], text: string) => rules.find(([words]) => words.test(text))?.[1].split("|").find((p) => names.has(p));
export interface PhotoChoice { name: string; /** La photo montre bien ce modèle d'appareil. */ exact: boolean }

export function photoFor({ id, name, category }: Pick<Product, "id" | "name" | "category">): PhotoChoice | null {
  const text = plain(name);
  const model = category === "high-tech" && !ACCESSORY.test(text.split("(")[0]!) && match(MODELS, text);
  if (model) return { name: model, exact: true };
  const photo = match(BY_AISLE[category] ?? [...GROCERY, ...BASICS], text);
  if (!photo) return null;
  const choices = [photo, ...(OTHERS[photo] ?? []).filter((p) => names.has(p))];
  return { name: choices[id % choices.length]!, exact: false };
}
