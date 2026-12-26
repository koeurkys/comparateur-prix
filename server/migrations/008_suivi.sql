-- Produits suivis. Le dernier prix connu sert de référence : une même baisse ne prévient qu'une fois.
CREATE TABLE follows (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  product_id integer NOT NULL REFERENCES products ON DELETE CASCADE,
  area text NOT NULL,
  -- Prix souhaité. Nul : prévenir à chaque baisse.
  target_amount integer CHECK (target_amount > 0),
  last_amount integer,
  last_store_id integer REFERENCES stores ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, product_id)
);
CREATE INDEX follows_area ON follows (area);

CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('drop', 'rise', 'event')),
  title text NOT NULL,
  body text NOT NULL,
  url text NOT NULL,
  -- Empêche de rappeler deux fois le même événement.
  event_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (user_id, event_key)
);
CREATE INDEX notifications_user ON notifications (user_id, id DESC);

-- Appareils qui acceptent les notifications.
CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
-- Clés qui identifient l'application auprès des services de notification, créées au premier usage.
CREATE TABLE push_keys (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  public_key text NOT NULL,
  private_key text NOT NULL
);

ALTER TABLE users ADD COLUMN remind_events boolean NOT NULL DEFAULT false;

-- Événements dont la date est fixée chaque année par une décision. Les autres se calculent (events.ts).
CREATE TABLE events (
  id serial PRIMARY KEY,
  name text NOT NULL,
  starts_on date NOT NULL,
  ends_on date CHECK (ends_on >= starts_on),
  UNIQUE (name, starts_on)
);
INSERT INTO events (name, starts_on, ends_on) VALUES
  ('Nouvel An chinois', '2027-02-06', NULL), ('Nouvel An chinois', '2028-01-26', NULL), ('Nouvel An chinois', '2029-02-13', NULL),
  -- Arrêté adopté en conseil des ministres le 18 mars 2026.
  ('Rentrée scolaire', '2027-08-23', NULL);
