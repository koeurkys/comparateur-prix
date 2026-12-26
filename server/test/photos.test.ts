import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import credits from "../../web/public/photos/credits.json" with { type: "json" };
import names from "../../web/src/photo-names.json" with { type: "json" };
import { photoFor } from "../../web/src/photo-rules.js";

const photo = (name: string, category: string) => photoFor({ id: 0, name, category });

it("chaque photo existe et cite sa source", () => {
  for (const name of names) {
    expect(existsSync(fileURLToPath(new URL(`../../web/public/photos/${name}.webp`, import.meta.url))), name).toBe(true);
    expect(existsSync(fileURLToPath(new URL(`../../web/public/photos/petites/${name}.webp`, import.meta.url))), name).toBe(true);
    const credit = (credits as Record<string, { page: string; license: string; licenseUrl: string; author?: string }>)[name];
    expect(credit?.page && credit.licenseUrl, name).toMatch(/^https:/);
    if (credit!.license.startsWith("CC BY")) expect(credit!.author, name).toBeTruthy();
  }
});
it("un modèle d'appareil ne reçoit jamais la photo d'un autre modèle", () => {
  expect(photo("Apple iPhone X (occasion)", "high-tech")).toEqual({ name: "iphone-x", exact: true });
  expect(photo("Apple iPhone XR (occasion)", "high-tech")).toEqual({ name: "iphone-xr", exact: true });
  expect(photo("Apple iPhone 14 Pro Max (reconditionné)", "high-tech")).toEqual({ name: "iphone-14-pro-max", exact: true });
  expect(photo("Apple iPhone 17e", "high-tech")?.exact).toBe(false);
  expect(photo("Apple iPhone 7 (occasion, sans accessoires)", "high-tech")).toEqual({ name: "iphone-7", exact: true });
  expect(photo("Verre trempé pour iPhone (iPhone X)", "high-tech")).toBeNull();
});
it("les mots du rayon décident du sens", () => {
  expect(photo("Aloha Eau de parfum 30 ml", "hygiene")?.name).toMatch(/^perfume/);
  expect(photo("Eau de source", "boissons")?.name).toBe("water");
  expect(photo("Citronnelle en paquet", "fruits-legumes")?.name).not.toBe("lemon");
});
