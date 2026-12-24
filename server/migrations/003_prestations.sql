-- Métiers sur deux niveaux : une famille (parent_id nul) contient des métiers. Tout s'ajoute depuis l'application.
CREATE TABLE trades (
  id serial PRIMARY KEY,
  parent_id integer REFERENCES trades,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  icon text,
  position smallint NOT NULL DEFAULT 50,
  -- Un métier proposé par un professionnel reste invisible jusqu'à l'accord de l'équipe.
  approved boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX trades_name ON trades (normalize_text(name));
CREATE INDEX trades_parent ON trades (parent_id);

-- Critère de comparaison d'un métier. Placé sur une famille, il vaut pour tous ses métiers.
CREATE TABLE trade_criteria (
  id serial PRIMARY KEY,
  trade_id integer NOT NULL REFERENCES trades ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('choice', 'yes_no')),
  options text[] NOT NULL DEFAULT '{}',
  position smallint NOT NULL DEFAULT 50,
  UNIQUE (trade_id, name),
  CHECK (kind = 'yes_no' OR cardinality(options) >= 2)
);

CREATE TABLE providers (
  id serial PRIMARY KEY,
  owner_id uuid UNIQUE REFERENCES users ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  area text NOT NULL,
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  hidden boolean NOT NULL DEFAULT false,
  -- Fiche venue d'une source ouverte ou collectée : elle n'a alors pas de propriétaire.
  source_id integer REFERENCES sources,
  external_ref text,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, external_ref)
);

-- Une formule d'un professionnel. Le montant est nul seulement pour un travail sur devis.
CREATE TABLE offers (
  id serial PRIMARY KEY,
  provider_id integer NOT NULL REFERENCES providers ON DELETE CASCADE,
  trade_id integer NOT NULL REFERENCES trades,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  basis text NOT NULL CHECK (basis IN ('fixed', 'hour', 'day', 'km', 'm2', 'quote')),
  amount integer CHECK (amount > 0),
  is_minimum boolean NOT NULL DEFAULT false,
  duration_minutes integer CHECK (duration_minutes > 0),
  -- { "<id du critère>": true } ou { "<id du critère>": ["Femme", "Enfant"] }
  attributes jsonb NOT NULL DEFAULT '{}',
  -- Nul quand le tarif vient du professionnel lui-même.
  source_id integer REFERENCES sources,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((basis = 'quote') = (amount IS NULL))
);
CREATE INDEX offers_trade ON offers (trade_id);
CREATE INDEX offers_provider ON offers (provider_id);

-- Historique : une ligne à chaque changement de tarif.
CREATE TABLE offer_prices (
  offer_id integer NOT NULL REFERENCES offers ON DELETE CASCADE,
  basis text NOT NULL,
  amount integer,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX offer_prices_offer ON offer_prices (offer_id, observed_at);

CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id integer NOT NULL REFERENCES providers ON DELETE CASCADE,
  type text NOT NULL,
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX photos_provider ON photos (provider_id, created_at);

INSERT INTO trades (slug, name, icon, position) VALUES
  ('beaute', 'Beauté et bien-être', 'sparkles', 1), ('travaux', 'Maison et travaux', 'hammer', 2),
  ('auto-moto', 'Auto et moto', 'car', 3), ('famille', 'Famille et aide à la personne', 'heart', 4),
  ('cours', 'Cours et formation', 'graduation', 5), ('informatique', 'Informatique et numérique', 'laptop', 6),
  ('evenements', 'Fêtes et événements', 'party', 7), ('transport', 'Transport et déménagement', 'truck', 8),
  ('animaux-services', 'Services pour animaux', 'paw', 9), ('conseil', 'Conseil et administratif', 'briefcase', 10),
  ('artisanat', 'Artisanat et réparation', 'scissors', 11), ('loisirs', 'Loisirs et tourisme', 'palm', 12);

INSERT INTO trades (parent_id, slug, name, icon, position)
SELECT f.id, t.slug, t.name, t.icon, t.position FROM (VALUES
  ('beaute', 'coiffeur', 'Coiffeur', 'scissors', 1), ('beaute', 'barbier', 'Barbier', 'scissors', 2),
  ('beaute', 'estheticienne', 'Esthéticienne', NULL, 3), ('beaute', 'manucure', 'Manucure', NULL, 4),
  ('beaute', 'massage', 'Massage', NULL, 5), ('beaute', 'coach-sportif', 'Coach sportif', 'dumbbell', 6), ('beaute', 'tatoueur', 'Tatoueur', NULL, 7),
  ('travaux', 'macon', 'Maçon', 'brick', 1), ('travaux', 'plombier', 'Plombier', 'droplet', 2),
  ('travaux', 'electricien', 'Électricien', 'zap', 3), ('travaux', 'peintre', 'Peintre en bâtiment', 'paint', 4),
  ('travaux', 'menuisier', 'Menuisier', NULL, 5), ('travaux', 'carreleur', 'Carreleur', 'brick', 6),
  ('travaux', 'couvreur', 'Couvreur', NULL, 7), ('travaux', 'climatisation', 'Climatisation', 'snowflake', 8),
  ('travaux', 'jardinier', 'Jardinier', 'tree', 9), ('travaux', 'menage', 'Ménage', 'spray', 10),
  ('travaux', 'piscine', 'Entretien de piscine', 'droplet', 11), ('travaux', 'terrassement', 'Terrassement', NULL, 12),
  ('travaux', 'serrurier', 'Serrurier', 'key', 13), ('travaux', 'architecte', 'Architecte', 'ruler', 14),
  ('auto-moto', 'garagiste', 'Garagiste', 'wrench', 1), ('auto-moto', 'carrossier', 'Carrossier', 'paint', 2),
  ('auto-moto', 'lavage-auto', 'Lavage auto', 'droplet', 3), ('auto-moto', 'auto-ecole', 'Auto-école', NULL, 4),
  ('auto-moto', 'location-voiture', 'Location de voiture', 'key', 5),
  ('famille', 'babysitting', 'Garde d''enfants', 'baby', 1), ('famille', 'aide-domicile', 'Aide à domicile', NULL, 2),
  ('cours', 'soutien-scolaire', 'Soutien scolaire', 'book', 1), ('cours', 'langues', 'Cours de langues', 'languages', 2),
  ('cours', 'musique', 'Cours de musique', 'music', 3), ('cours', 'cours-sport', 'Cours de sport', 'dumbbell', 4),
  ('informatique', 'depannage-informatique', 'Dépannage informatique', NULL, 1), ('informatique', 'site-internet', 'Création de site internet', 'globe', 2),
  ('informatique', 'reparation-telephone', 'Réparation de téléphone', 'phone', 3), ('informatique', 'graphiste', 'Graphiste', 'paint', 4),
  ('evenements', 'photographe', 'Photographe', 'camera', 1), ('evenements', 'traiteur', 'Traiteur', 'chef', 2),
  ('evenements', 'dj', 'DJ et animation', 'music', 3), ('evenements', 'location-materiel', 'Location de matériel', NULL, 4), ('evenements', 'fleuriste', 'Fleuriste', 'flower', 5),
  ('transport', 'demenageur', 'Déménageur', NULL, 1), ('transport', 'taxi', 'Taxi et transport', 'car', 2), ('transport', 'livraison', 'Livraison', NULL, 3),
  ('animaux-services', 'toilettage', 'Toilettage', NULL, 1), ('animaux-services', 'garde-animaux', 'Garde d''animaux', NULL, 2), ('animaux-services', 'dressage', 'Éducation canine', NULL, 3),
  ('conseil', 'comptable', 'Comptable', 'calculator', 1), ('conseil', 'traducteur', 'Traducteur', 'languages', 2), ('conseil', 'redaction', 'Aide administrative', NULL, 3),
  ('artisanat', 'couturier', 'Couture et retouches', NULL, 1), ('artisanat', 'reparation-electromenager', 'Réparation d''électroménager', 'wrench', 2), ('artisanat', 'bijoutier', 'Bijoutier', 'gem', 3),
  ('loisirs', 'guide', 'Guide et excursions', 'map', 1), ('loisirs', 'bateau', 'Sortie en bateau', 'boat', 2), ('loisirs', 'plongee', 'Plongée', 'waves', 3)
) AS t (family, slug, name, icon, position) JOIN trades f ON f.slug = t.family;

INSERT INTO trade_criteria (trade_id, name, kind, options, position)
SELECT t.id, c.name, c.kind, c.options, c.position FROM (VALUES
  ('coiffeur', 'Pour', 'choice', ARRAY['Femme', 'Homme', 'Enfant'], 1),
  ('coiffeur', 'Prestation', 'choice', ARRAY['Coupe', 'Brushing', 'Couleur', 'Mèches', 'Tresses', 'Lissage', 'Mariage'], 2),
  ('beaute', 'À domicile', 'yes_no', '{}', 10),
  ('travaux', 'Type de travaux', 'choice', ARRAY['Neuf', 'Rénovation', 'Dépannage', 'Entretien'], 1),
  ('travaux', 'Fournitures comprises', 'yes_no', '{}', 2), ('travaux', 'Déplacement compris', 'yes_no', '{}', 3),
  ('travaux', 'Garantie décennale', 'yes_no', '{}', 4),
  ('auto-moto', 'Pièces comprises', 'yes_no', '{}', 1),
  ('cours', 'Niveau', 'choice', ARRAY['Débutant', 'Intermédiaire', 'Avancé'], 1), ('cours', 'Format', 'choice', ARRAY['Individuel', 'En groupe'], 2),
  ('cours', 'À distance', 'yes_no', '{}', 3), ('informatique', 'À distance', 'yes_no', '{}', 1), ('conseil', 'À distance', 'yes_no', '{}', 1),
  ('famille', 'À domicile', 'yes_no', '{}', 1), ('evenements', 'Déplacement compris', 'yes_no', '{}', 1),
  ('transport', 'Assurance comprise', 'yes_no', '{}', 1), ('animaux-services', 'À domicile', 'yes_no', '{}', 1), ('artisanat', 'À domicile', 'yes_no', '{}', 1),
  ('loisirs', 'Matériel compris', 'yes_no', '{}', 1), ('loisirs', 'Format', 'choice', ARRAY['Privé', 'En groupe'], 2)
) AS c (slug, name, kind, options, position) JOIN trades t ON t.slug = c.slug;
