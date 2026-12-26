-- Sites à l'essai : une page lue pour savoir s'ils acceptent notre robot. Rien n'est collecté tant qu'ils ne sont pas autorisés.
INSERT INTO sources (code, name, kind, base_confidence, license, terms_url, authorized) VALUES
  ('site-elien', 'Site elien.pf', 'store_site', 90, 'Conditions lues le 26/12/2026 : seules les photos sont réservées', 'https://www.elien.pf/CGV/', false),
  ('site-tahitiphone', 'Site tahitiphone.pf', 'store_site', 90, 'Conditions lues le 26/12/2026 : aucune restriction de réutilisation trouvée', 'https://www.tahitiphone.pf/', false);
