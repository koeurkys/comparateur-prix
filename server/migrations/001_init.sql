CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- unaccent() n'est que STABLE : ce relais permet de l'utiliser dans une colonne générée et un index.
CREATE FUNCTION normalize_text(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, t)) $$;

CREATE TABLE regions (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  currency char(3) NOT NULL,
  -- Nombre de décimales de la devise : 0 pour le franc Pacifique, 2 pour l'euro.
  currency_decimals smallint NOT NULL DEFAULT 2,
  timezone text NOT NULL,
  -- Coût d'un kilomètre en voiture, en plus petite unité de la devise.
  travel_cost_per_km integer NOT NULL DEFAULT 0
);

CREATE TABLE chains (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  -- Affiché aux utilisateurs, jamais utilisé dans un classement.
  is_partner boolean NOT NULL DEFAULT false
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'premium')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  device text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE stores (
  id serial PRIMARY KEY,
  region_id integer NOT NULL REFERENCES regions,
  chain_id integer REFERENCES chains,
  name text NOT NULL,
  -- Île ou agglomération : on ne compare un panier qu'à l'intérieur d'une même zone.
  area text NOT NULL,
  address text NOT NULL DEFAULT '',
  lat double precision CHECK (lat BETWEEN -90 AND 90),
  lng double precision CHECK (lng BETWEEN -180 AND 180),
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (region_id, area, name)
);

CREATE TABLE categories (
  id serial PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  position smallint NOT NULL DEFAULT 0
);

CREATE TABLE products (
  id serial PRIMARY KEY,
  gtin text UNIQUE CHECK (gtin ~ '^[0-9]{8,14}$'),
  name text NOT NULL,
  brand text NOT NULL DEFAULT '',
  category_id integer NOT NULL REFERENCES categories,
  -- Contenu total du paquet, en grammes, millilitres ou pièces.
  quantity numeric(12, 3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL CHECK (unit IN ('g', 'ml', 'piece')),
  image_url text,
  is_demo boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  search_text text GENERATED ALWAYS AS (normalize_text(name || ' ' || brand)) STORED
);
CREATE INDEX products_search ON products USING gin (search_text gin_trgm_ops);
CREATE INDEX products_category ON products (category_id);
CREATE UNIQUE INDEX products_identity
  ON products (normalize_text(name), normalize_text(brand), quantity, unit);

CREATE TABLE sources (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('user', 'staff', 'store_feed', 'official', 'open_data', 'demo')),
  base_confidence smallint NOT NULL CHECK (base_confidence BETWEEN 0 AND 100),
  license text,
  terms_url text,
  -- Une source sans autorisation enregistrée est refusée à l'entrée.
  authorized boolean NOT NULL DEFAULT false
);

-- Historique : on y ajoute, on n'y efface rien.
CREATE TABLE price_observations (
  id bigserial PRIMARY KEY,
  product_id integer NOT NULL REFERENCES products,
  store_id integer NOT NULL REFERENCES stores,
  source_id integer NOT NULL REFERENCES sources,
  amount integer NOT NULL CHECK (amount > 0),
  currency char(3) NOT NULL,
  -- Renseigné seulement en promotion : prix hors promotion, s'il est connu.
  is_promo boolean NOT NULL DEFAULT false,
  regular_amount integer CHECK (regular_amount > amount),
  promo_ends_on date,
  observed_at timestamptz NOT NULL,
  collected_at timestamptz NOT NULL DEFAULT now(),
  confidence smallint NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  status text NOT NULL CHECK (status IN ('accepted', 'quarantined', 'rejected')),
  review_reason text,
  reviewed_by uuid REFERENCES users ON DELETE SET NULL,
  contributed_by uuid REFERENCES users ON DELETE SET NULL,
  CHECK (is_promo OR (regular_amount IS NULL AND promo_ends_on IS NULL))
);
CREATE INDEX observations_history ON price_observations (product_id, store_id, observed_at) WHERE status = 'accepted';
CREATE INDEX observations_queue ON price_observations (collected_at) WHERE status = 'quarantined';

CREATE TABLE current_prices (
  product_id integer NOT NULL REFERENCES products ON DELETE CASCADE,
  store_id integer NOT NULL REFERENCES stores ON DELETE CASCADE,
  observation_id bigint NOT NULL REFERENCES price_observations,
  amount integer NOT NULL,
  is_promo boolean NOT NULL,
  regular_amount integer,
  promo_ends_on date,
  confidence smallint NOT NULL,
  source_id integer NOT NULL REFERENCES sources,
  collected_at timestamptz NOT NULL,
  last_verified_at timestamptz NOT NULL,
  PRIMARY KEY (product_id, store_id)
);
CREATE INDEX current_prices_store ON current_prices (store_id);

CREATE TABLE lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  -- Jeton du lien d'invitation, nul tant que la liste n'est pas partagée.
  invite_token text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE list_members (
  list_id uuid NOT NULL REFERENCES lists ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'editor')),
  PRIMARY KEY (list_id, user_id)
);
CREATE INDEX list_members_user ON list_members (user_id);
CREATE TABLE list_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id uuid NOT NULL REFERENCES lists ON DELETE CASCADE,
  product_id integer REFERENCES products,
  -- Article libre (« pain »), sans prix associé.
  label text,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 999),
  checked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((product_id IS NULL) <> (label IS NULL)),
  UNIQUE (list_id, product_id)
);

INSERT INTO regions (code, name, currency, currency_decimals, timezone, travel_cost_per_km)
VALUES ('PF', 'Polynésie française', 'XPF', 0, 'Pacific/Tahiti', 0);

INSERT INTO sources (code, name, kind, base_confidence, license, terms_url, authorized) VALUES
  ('user', 'Relevé d''un utilisateur', 'user', 60, NULL, NULL, true),
  ('staff', 'Relevé de l''équipe', 'staff', 90, NULL, NULL, true),
  ('open-prices', 'Open Prices (Open Food Facts)', 'open_data', 65, 'ODbL', 'https://openfoodfacts.github.io/open-prices/guides/API/', false),
  ('dgae', 'Météo des prix, DGAE', 'official', 90, 'Autorisation préalable requise', 'https://www.service-public.pf/dgae/mentions-legales/', false);

INSERT INTO categories (slug, name, position) VALUES
  ('fruits-legumes', 'Fruits et légumes', 1), ('viandes-poissons', 'Viandes et poissons', 2),
  ('cremerie', 'Crèmerie et œufs', 3), ('epicerie-salee', 'Épicerie salée', 4),
  ('epicerie-sucree', 'Épicerie sucrée', 5), ('pain', 'Pain et viennoiserie', 6),
  ('boissons', 'Boissons', 7), ('surgeles', 'Surgelés', 8), ('bebe', 'Bébé', 9),
  ('hygiene', 'Hygiène et beauté', 10), ('entretien', 'Entretien', 11), ('autres', 'Autres', 12);
