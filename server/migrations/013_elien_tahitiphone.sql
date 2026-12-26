-- Les deux sites acceptent notre robot : on collecte leurs prix. Une source « single_page » présente des articles sans lien sur une même page.
ALTER TABLE sources ADD COLUMN single_page boolean NOT NULL DEFAULT false;
UPDATE sources SET authorized = true, last_pass_at = NULL, last_pass_error = NULL WHERE code IN ('site-elien', 'site-tahitiphone');
UPDATE sources SET single_page = true, terms_url = 'https://www.tahitiphone.pf/mentions-legales.html' WHERE code = 'site-tahitiphone';
UPDATE sources SET terms_url = 'https://www.elien.pf/mentions_legales/' WHERE code = 'site-elien';

INSERT INTO chains (name) VALUES ('E''lien'), ('Tahitiphone') ON CONFLICT DO NOTHING;
INSERT INTO stores (region_id, chain_id, name, area, address)
SELECT r.id, c.id, v.name, 'Tahiti', v.address
FROM (VALUES ('E''lien', 'E''lien, boutique en ligne', 'Vente en ligne sur elien.pf, livraison en plus'), ('Tahitiphone', 'Tahitiphone', 'Cinq boutiques, prix sans abonnement affichés sur tahitiphone.pf')) AS v (chain, name, address)
JOIN chains c ON c.name = v.chain JOIN regions r ON r.code = 'PF'
ON CONFLICT DO NOTHING;
