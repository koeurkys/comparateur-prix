import { describe, expect, it } from "vitest";
import { commonName, groupVariants, variantLabel } from "../src/variants.js";

describe("déclinaisons d'un même article", () => {
  it("garde la partie commune des noms, sans couper un mot", () => {
    const shades = ["Coverfit Fond de teint fluide - 210d-vanille-dore", "Coverfit Fond de teint fluide - 220r-sable-rose"];
    expect(commonName(shades)).toBe("Coverfit Fond de teint fluide");
    expect(variantLabel(shades[1]!, commonName(shades))).toBe("220r sable rose");
    const phones = ["Apple iPhone 7 (occasion, 128 Go, Rose)", "Apple iPhone 7 (occasion, 256 Go, Noir)"];
    expect(commonName(phones)).toBe("Apple iPhone 7 (occasion)");
    expect(variantLabel(phones[0]!, commonName(phones))).toBe("128 Go, Rose");
    expect(commonName(["Abonnement (1 an)", "Abonnement (3 mois)"])).toBe("Abonnement");
    expect(commonName(["Abonnement", "Abonnement (3 mois)"])).toBe("Abonnement");
    expect(commonName(["Blue Summer EAU DE PARFUM 100 ML", "Blue Summer Eau de parfum 30ml"])).toBe("Blue Summer EAU DE PARFUM");
    expect(commonName(["Rouge", "Bleu"])).toBe("Rouge");
    expect(variantLabel("Apple iPhone XS (occasion, 64 Go (sans Face ID), Grey)", "Apple iPhone XS (occasion)")).toBe("64 Go (sans Face ID), Grey");
  });
  it("montre une seule fiche par page, au prix le plus bas", () => {
    const item = (id: number, family: string | null, amount: number, current = true) => ({ id, name: `Vernis - ${id}`, family, prices: [{ amount, current }] });
    const grouped = groupVariants([item(1, "a", 500), item(2, null, 100), item(3, "a", 300), item(4, "a", 200, false), item(5, "b", 90)]);
    expect(grouped.map((p) => p.id)).toEqual([3, 2, 5]);
    expect(grouped[0]!.variants).toEqual({ count: 3, name: "Vernis", from: true });
    expect(grouped[2]!.variants).toBeNull();
  });
});
