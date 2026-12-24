-- Entreprises venues d'une source ouverte : on connaît leur métier, pas encore leurs tarifs.
INSERT INTO sources (code, name, kind, base_confidence, license, terms_url, authorized) VALUES
  ('rte-ispf', 'Répertoire des entreprises, ISPF', 'open_data', 90, 'ODbL', 'https://www.data.gouv.fr/datasets/repertoire-des-entreprises', true);
ALTER TABLE sources ADD COLUMN imported_at timestamptz;

CREATE TABLE provider_trades (
  provider_id integer NOT NULL REFERENCES providers ON DELETE CASCADE,
  trade_id integer NOT NULL REFERENCES trades ON DELETE CASCADE,
  PRIMARY KEY (provider_id, trade_id)
);
CREATE INDEX provider_trades_trade ON provider_trades (trade_id);

-- Activité déclarée (code NAF 2008) et métier correspondant.
CREATE TABLE trade_activities (
  naf text NOT NULL,
  trade_id integer NOT NULL REFERENCES trades ON DELETE CASCADE,
  PRIMARY KEY (naf, trade_id)
);
INSERT INTO trade_activities (naf, trade_id)
SELECT a.naf, t.id FROM (VALUES
  ('9602A', 'coiffeur'), ('9602B', 'estheticienne'), ('9604Z', 'massage'),
  ('4399C', 'macon'), ('4322A', 'plombier'), ('4321A', 'electricien'), ('4334Z', 'peintre'), ('4332A', 'menuisier'), ('4333Z', 'carreleur'),
  ('4391B', 'couvreur'), ('4322B', 'climatisation'), ('8130Z', 'jardinier'), ('8121Z', 'menage'), ('4312A', 'terrassement'), ('4312B', 'terrassement'), ('7111Z', 'architecte'),
  ('4520A', 'garagiste'), ('8553Z', 'auto-ecole'), ('7711A', 'location-voiture'), ('8891A', 'babysitting'), ('8810A', 'aide-domicile'),
  ('8551Z', 'cours-sport'), ('9511Z', 'depannage-informatique'), ('6201Z', 'site-internet'), ('9512Z', 'reparation-telephone'), ('7410Z', 'graphiste'),
  ('7420Z', 'photographe'), ('5621Z', 'traiteur'), ('7729Z', 'location-materiel'), ('4776Z', 'fleuriste'),
  ('4942Z', 'demenageur'), ('4932Z', 'taxi'), ('5320Z', 'livraison'), ('6920Z', 'comptable'), ('7430Z', 'traducteur'),
  ('9522Z', 'reparation-electromenager'), ('4777Z', 'bijoutier'), ('3212Z', 'bijoutier'), ('7990Z', 'guide'), ('5010Z', 'bateau')
) AS a (naf, slug) JOIN trades t ON t.slug = a.slug;
