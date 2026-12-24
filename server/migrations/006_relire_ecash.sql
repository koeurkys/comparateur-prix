-- Les articles notés « A+ » avaient été enregistrés sans la mention « occasion » : on relit le site pour corriger leur nom.
UPDATE collected_pages SET checked_at = NULL WHERE source_id = (SELECT id FROM sources WHERE code = 'site-ecash');
