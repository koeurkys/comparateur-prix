-- Des teintes en rupture étaient affichées comme en vente : on relit les pages Adopt qui réunissent plusieurs teintes.
UPDATE collected_pages SET checked_at = NULL
WHERE source_id = (SELECT id FROM sources WHERE code = 'site-adopt')
  AND url IN (SELECT page_url FROM collected_products WHERE source_id = (SELECT id FROM sources WHERE code = 'site-adopt') GROUP BY page_url HAVING count(*) > 1);
