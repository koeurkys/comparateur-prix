-- La référence du fabricant relie un même appareil vendu par deux magasins qui ne donnent pas tous son code-barres.
ALTER TABLE products ADD COLUMN model text CHECK (model ~ '^[A-Z0-9]+$');
CREATE INDEX products_model ON products (model) WHERE model IS NOT NULL;

INSERT INTO sources (code, name, kind, base_confidence, license, terms_url, authorized) VALUES
  ('site-tesa', 'Site tesa.pf', 'store_site', 90, 'Conditions lues le 26/12/2026 : aucune restriction de réutilisation trouvée', 'https://www.tesa.pf/cgv', true),
  ('site-tahitimenager', 'Site tahitimenager.pf', 'store_site', 90, 'Conditions lues le 26/12/2026 : aucune restriction de réutilisation trouvée', 'https://www.tahitimenager.pf/mentionslegales/', true);

INSERT INTO chains (name) VALUES ('TESA'), ('Tahiti Ménager') ON CONFLICT DO NOTHING;
INSERT INTO stores (region_id, chain_id, name, area, address)
SELECT r.id, c.id, v.name, 'Tahiti', v.address
FROM (VALUES ('TESA', 'TESA, boutique en ligne', 'Vente en ligne sur tesa.pf'), ('Tahiti Ménager', 'Tahiti Ménager, boutique en ligne', 'Vente en ligne sur tahitimenager.pf')) AS v (chain, name, address)
JOIN chains c ON c.name = v.chain JOIN regions r ON r.code = 'PF'
ON CONFLICT DO NOTHING;
