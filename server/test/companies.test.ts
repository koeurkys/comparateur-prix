import { describe, expect, it } from "vitest";
import { islandOf, readable, readCompanies, splitLine, tradeName } from "../src/services/companies.js";

const HEADER = "Nom_ENT;code_Fjur;NumtahETA;Nom_ETAB;Com_ETAB;Com_ETAB_libelle;NAF2008_ETAB;Rad_ENT;Reins_ENT;Rad_ETAB;Reins_ETAB";
async function read(...rows: string[]) {
  const out = [];
  for await (const c of readCompanies((async function* () { yield* [HEADER, ...rows]; })(), new Set(["9602A"]))) out.push(c);
  return out;
}

describe("annuaire des entreprises", () => {
  it("ne publie jamais le nom d'une personne", () => {
    expect(tradeName("190", "TEHEI Moana", "")).toBeNull();
    expect(tradeName("190", "TEHEI Moana", "MOANA TEHEI")).toBeNull();
    expect(tradeName("190", "TEHEI Moana", "MOANA MARIE")).toBeNull();
    expect(tradeName("190", "TEHEI Moana", "MOANA COIFFURE")).toBe("MOANA COIFFURE");
    expect(tradeName("190", "TEHEI Moana", "BLK BARBER")).toBe("BLK BARBER");
    expect(tradeName("541", "SARL LAGON", "")).toBe("SARL LAGON");
  });

  it("garde les établissements ouverts ou réinscrits, dans une activité connue", async () => {
    const found = await read(
      "A;541;1-001;SALON A;35000;Papeete;9602A;;;;", "B;541;2-001;SALON B;35000;Papeete;9602A;01/02/2020;;;",
      "C;541;3-001;SALON C;29100;Afareaitu;9602A;01/02/2020;05/06/2021;;", "D;541;4-001;SALON D;35000;Papeete;9602A;;;09/12/2024;01/01/2020",
      "E;541;5-001;BANQUE;35000;Papeete;6419Z;;;;", "F;541;6-001;SALON F;99999;Hors Polynésie;9602A;;;;");
    expect(found.map((c) => [c.ref, c.name, c.area, c.town])).toEqual([["1-001", "Salon A", "Tahiti", "Papeete"], ["3-001", "Salon C", "Moorea", "Afareaitu"]]);
    await expect(async () => { for await (const _ of readCompanies((async function* () { yield "Autre;Format"; })(), new Set())); }).rejects.toThrow(/format/);
  });

  it("lit les guillemets, les îles et met les noms en forme", () => {
    expect(splitLine('a;"b;""c""";;d')).toEqual(["a", 'b;"c"', "", "d"]);
    expect([islandOf("35000", "Papeete"), islandOf("40400", "Tikehau"), islandOf("29300", "Maiao"), islandOf("99000", "Non déclaré")]).toEqual(["Tahiti", "Tikehau", "Maiao", null]);
    expect(readable("LM COIFFURE DU  LAGON")).toBe("LM Coiffure du Lagon");
    expect(readable("L'ATELIER D'ÉMILIE")).toBe("L'Atelier d'Émilie");
  });
});
