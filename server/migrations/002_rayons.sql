UPDATE categories SET position = 99 WHERE slug = 'autres';
INSERT INTO categories (slug, name, position) VALUES
  ('animaux', 'Animaux', 12), ('maison', 'Maison et bricolage', 13), ('high-tech', 'High-tech et électroménager', 14),
  ('mode', 'Mode', 15), ('auto', 'Auto et carburant', 16);
