# Comparateur de prix

Application pour rechercher un produit, comparer son prix entre les magasins de Polynésie française et préparer ses courses au meilleur coût. Elle fonctionne dans un navigateur et s'installe sur téléphone et ordinateur (PWA).

## Ce qui fonctionne (phase 1)

- Comptes, connexion et suppression du compte
- Recherche par nom, marque, rayon ou code-barres, avec tolérance aux fautes de frappe
- Comparaison des magasins, prix au kilo, au litre ou à la pièce, promotions, historique
- Signalement de prix, avec détection des doublons et des prix aberrants
- Listes de courses partagées et synchronisées
- Estimation du panier dans un magasin ou réparti sur plusieurs, trajets compris si on le souhaite
- Équivalents moins chers dans le panier : même produit, autre marque ou autre format, avec le nouveau total
- Carte des magasins et distances
- Lecture d'un code-barres avec l'appareil photo
- Suivi d'un prix : une alerte dans l'application, et sur l'appareil si la personne l'accepte, quand un prix vérifié baisse ou atteint le montant voulu
- Calendrier des fêtes, avec un rappel deux semaines avant

La suite est décrite dans les [issues](../../issues), une par fonctionnalité.

## Démarrer

Il faut Node.js 22 et Docker (ou une base PostgreSQL 16).

```sh
docker compose up -d        # base de données locale
cp .env.example .env
npm install
npm run seed:demo           # facultatif : magasins et prix FICTIFS
npm run dev                 # http://localhost:5173
```

Les migrations s'appliquent au démarrage du serveur.

| Commande | Effet |
| --- | --- |
| `npm run seed:demo -- --remove` | Retire les données fictives |
| `npm run admin -- adresse@exemple.pf` | Donne à un compte existant les droits de l'équipe (ajouter des magasins, vérifier les prix) |
| `npm test` | Lance les tests. Ils **vident** la base `prix_test`, ou celle de `TEST_DATABASE_URL` |
| `npm run typecheck` | Vérifie les types |
| `npm run build && npm start` | Version de production sur http://localhost:3000 |

La base de test se crée une fois : `docker compose exec db createdb -U prix prix_test`.

## Mettre en ligne

`render.yaml` décrit un service Render gratuit, à créer comme Blueprint à partir de ce dépôt.

1. Créez une base PostgreSQL, par exemple sur Neon, et copiez son adresse de connexion.
2. Créez le Blueprint et collez cette adresse dans `DATABASE_URL`, directement dans Render. Elle contient un mot de passe : ne l'écrivez jamais dans le dépôt.
3. Créez votre compte dans l'application, puis donnez-lui les droits de l'équipe dans l'éditeur SQL de la base : `UPDATE users SET role = 'admin' WHERE lower(email) = lower('adresse@exemple.pf');`

L'annuaire des professionnels vient du [Répertoire des entreprises de l'ISPF](https://www.data.gouv.fr/datasets/repertoire-des-entreprises) (licence ODbL). Il se met à jour tout seul chaque semaine, sauf si `COMPANIES_IMPORT` vaut `false`.

La variable `DEMO_DATA` charge les données fictives (`true`) ou les retire au démarrage suivant (`false`).

Les alertes sont contrôlées toutes les dix minutes, quand le service est éveillé. Les clés des notifications se créent toutes seules, il n'y a rien à régler. Les dates fixées chaque année, comme les soldes, s'ajoutent sur la page du calendrier avec un compte administrateur.

Les prix d'Ecash, d'Adopt, d'E'lien et de Tahitiphone sont lus sur leurs sites, sans IA, en suivant leur `robots.txt` : une page toutes les deux secondes, ou plus lentement si le site le demande. Une page est relue chaque jour, sauf si `every` dit autre chose dans `sites.ts`. `COLLECT_PRICES=false` arrête tout. Pour arrêter un seul site : `UPDATE sources SET authorized = false WHERE code = 'site-ecash';`. `GET /api/collect` montre où en est chaque site. TESA et Tahiti Ménager sont prêts, mais leurs sites refusent les robots, et on ne contourne pas un refus. Pour savoir si un nouveau site accepte la lecture, l'ajouter à `TRIALS` avec une source non autorisée.

La collecte avance seulement quand le service est éveillé, et reprend où elle s'était arrêtée. Comme l'offre gratuite de Render l'endort sans visite, `.github/workflows/collecte.yml` le garde éveillé 75 minutes chaque nuit.

L'offre gratuite de Render met le service en veille : la première visite peut prendre environ une minute.

## Organisation du code

```
server/migrations   structure de la base
server/src/prices   contrôle des prix (ingest.ts) et statut d'un prix (freshness.ts)
server/src/collect  lecture des prix sur les sites de magasins (sites.ts : un site par entrée)
server/src/basket.ts  calcul du panier, sans accès à la base
server/src/catalog.ts recherche et comparaison
server/src/app.ts   routes de l'API
server/src/services prestations : métiers, fiches, formules et photos (pricing.ts classe les prix)
web/src/pages       écrans
```

## Règles à respecter

1. **Tout prix passe par `submitPrice`.** Rien d'autre que `prices/ingest.ts` n'écrit dans `price_observations` ou `current_prices`.
2. **Un vieux prix n'est jamais présenté comme actuel.** `effectivePrice` décide du statut à chaque lecture : vérifié (7 jours), récent (14 jours), non vérifié, promotion expirée.
3. **Un prix estimé est toujours signalé** et n'entre jamais dans l'historique.
4. **Une source sans autorisation reste bloquée** (`sources.authorized`). La Météo des prix de la DGAE l'est tant que son accord écrit n'est pas obtenu : ses [mentions légales](https://www.service-public.pf/dgae/mentions-legales/) réservent l'extraction.
5. **Un partenariat n'influence aucun classement.**

Fond de carte © contributeurs OpenStreetMap.
