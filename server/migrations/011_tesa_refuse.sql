-- Le site de TESA refuse les robots (réponse 403), même si ses conditions n'en parlent pas. On n'y retourne pas sans son accord.
UPDATE sources SET authorized = false, license = 'Le site refuse les robots : accord du magasin nécessaire' WHERE code = 'site-tesa';
