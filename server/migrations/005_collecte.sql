-- Prix lus sur les sites de magasins, sans IA. Une page est relue une fois par jour, un arrêt en cours de route ne perd rien.
ALTER TABLE sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE sources ADD CONSTRAINT sources_kind_check CHECK (kind IN ('user', 'staff', 'store_feed', 'store_site', 'official', 'open_data', 'demo'));

-- "authorized" à false arrête la collecte d'un site à la prochaine page.
INSERT INTO sources (code, name, kind, base_confidence, license, terms_url, authorized) VALUES
  ('site-ecash', 'Site ecash.pf', 'store_site', 90, 'Conditions lues le 24/12/2026 : aucune restriction de réutilisation trouvée', 'https://ecash.pf/blogs/news/conditions-generales-de-vente', true),
  ('site-adopt', 'Site adopt.pf', 'store_site', 90, 'Conditions lues le 24/12/2026 : aucune restriction de réutilisation trouvée', 'https://www.adopt.pf/mentions-legales/', true);

INSERT INTO chains (name) VALUES ('Ecash'), ('Adopt') ON CONFLICT DO NOTHING;
INSERT INTO stores (region_id, chain_id, name, area, address)
SELECT r.id, c.id, v.name, 'Tahiti', v.address
FROM (VALUES ('Ecash', 'Ecash, boutique en ligne', 'Vente en ligne sur ecash.pf'), ('Adopt', 'Adopt, boutique en ligne', 'Vente en ligne sur adopt.pf')) AS v (chain, name, address)
JOIN chains c ON c.name = v.chain JOIN regions r ON r.code = 'PF'
ON CONFLICT DO NOTHING;

CREATE TABLE collected_pages (
  source_id integer NOT NULL REFERENCES sources ON DELETE CASCADE,
  url text NOT NULL,
  -- Nul tant que la page n'a jamais été lue.
  checked_at timestamptz,
  PRIMARY KEY (source_id, url)
);
-- Article du site (une page peut vendre plusieurs déclinaisons) et produit correspondant.
CREATE TABLE collected_products (
  source_id integer NOT NULL,
  external_id text NOT NULL,
  page_url text NOT NULL,
  product_id integer NOT NULL REFERENCES products ON DELETE CASCADE,
  PRIMARY KEY (source_id, external_id),
  UNIQUE (source_id, product_id),
  FOREIGN KEY (source_id, page_url) REFERENCES collected_pages (source_id, url) ON DELETE CASCADE
);
