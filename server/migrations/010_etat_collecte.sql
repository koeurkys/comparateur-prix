-- Dernier passage de la collecte sur chaque site, pour voir qu'un site refuse ou ne répond plus.
ALTER TABLE sources ADD COLUMN last_pass_at timestamptz, ADD COLUMN last_pass_error text;
