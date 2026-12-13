# Déploiement de recette (Vercel + Supabase Postgres)

> Production : voir `DEPLOYMENT_PRODUCTION.md` (Cloudflare Pages + Render).

## 1. Créer et préparer Supabase

Créer un projet Supabase dédié à la recette. Dans **SQL Editor**, exécuter le contenu de `supabase/migrations/20261206000000_postgres_jsonb_store.sql`.

Dans **Connect**, copier l’URI PostgreSQL du **Transaction pooler**. Remplacer le mot de passe de base de données et conserver cette URI comme secret `SUPABASE_DB_URL`. Le backend l’utilise directement avec TLS ; aucune clé Supabase n’est intégrée au frontend.

La table `app_documents` héberge les entités de l’application au format JSONB. Les règles d’isolation CLIENT/OPERATOR/ADMIN restent vérifiées dans FastAPI. RLS est activé et les rôles navigateur n’ont aucun accès à la table.

## 2. Déployer l’API

Utiliser la branche `codex/deploiement-recette-vercel` pour la recette. Conserver `main` comme branche de Production : Vercel traite les autres branches comme des déploiements Preview.

Créer un projet Vercel relié au même dépôt GitHub, avec `backend` comme Root Directory. La fonction FastAPI est exportée par `server.py`; Vercel installe les dépendances de `backend/requirements.txt`.

Variables obligatoires dans les environnements Vercel Preview et Production du projet API :

- `SUPABASE_DB_URL` : URI PostgreSQL du Transaction pooler.
- `SUPABASE_POOL_SIZE` : `1` pour les fonctions serverless.
- `JWT_SECRET` : valeur aléatoire longue, propre à la recette.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` : identifiants de l’administrateur de recette.
- `OPERATOR_EMAIL`, `OPERATOR_PASSWORD` : identifiants opérateur de recette.
- `SEED_CLIENT_PASSWORD` : mot de passe des deux clients de démonstration créés par le seed.
- `CORS_ORIGINS` : origine exacte du frontend Vercel, sans slash final.
- `FRONTEND_URL` : même URL du frontend, utilisée pour construire les liens e-mail.
- Connexion Google : `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (callback exact `/api/auth/google/callback`).
- Connexion Apple : `APPLE_CLIENT_ID`, `APPLE_REDIRECT_URI` (callback HTTPS exact `/api/auth/apple/callback`).

Le backend initialise les index applicatifs et les données de référence au démarrage. Il crée les comptes de démonstration Awa et Koffi avec `SEED_CLIENT_PASSWORD`.

Enregistrer les URI de callback exactes dans les consoles Google et Apple. Les notifications e-mail restent désactivées tant qu'un fournisseur n'a pas été choisi et configuré. Autres variables facultatives : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

## 3. Déployer le frontend

Créer un second projet Vercel relié au même dépôt, avec `frontend` comme Root Directory. Framework : Create React App. Commande de build : `npm run build`. Dossier de sortie : `build`.

Ajouter `REACT_APP_BACKEND_URL` avec le domaine stable de l’API, sans `/api` final. Cette variable est incorporée au bundle au moment du build ; redéployer le frontend après l’avoir modifiée.

Le fichier `frontend/vercel.json` réécrit les routes client vers `index.html` pour préserver le routage React.

## 4. Démarrage local

Copier `backend/.env.example` vers `backend/.env`, renseigner l’URI PostgreSQL Supabase et les variables secrètes. Exécuter la migration SQL une fois, puis lancer l’API depuis `backend` avec `uvicorn server:app --reload --port 8000`.

Créer `frontend/.env.local` avec `REACT_APP_BACKEND_URL=http://localhost:8000`, installer les dépendances et lancer `npm start`.

## 5. Vérifier la recette

Ouvrir `/api/` sur le domaine de l’API (réponse attendue : `{"service":"ẸrùMi API","status":"ok"}`), puis le frontend. Vérifier inscription, connexion, ouverture de l’espace client et chargement des tarifs.

Ne pas utiliser cette recette pour des données réelles. Vérifier les conditions du forfait Vercel utilisé avant de publier le projet.

## 6. Domaine d'envoi des e-mails (Brevo)

Envoyer depuis une adresse Gmail fait souvent arriver les e-mails en spam : Gmail ne peut pas certifier qu'ils viennent bien de vous. Avec votre propre domaine :

1. Le domaine de production est `erumi.fr` (IONOS, DNS gérés par Cloudflare) : voir `DEPLOYMENT_PRODUCTION.md`. Pour la recette, ce guide reste valable avec un sous-domaine.
2. Dans Brevo : **Expéditeurs, domaines et IP > Domaines > Ajouter un domaine**. Brevo affiche 3 ou 4 enregistrements DNS (code Brevo, DKIM, DMARC).
3. Copiez ces enregistrements dans la zone DNS de votre registrar, puis cliquez sur **Authentifier** dans Brevo. La propagation peut prendre jusqu'à 24 h.
4. Créez l'expéditeur `notifications@votre-domaine` dans **Expéditeurs**.
5. Dans `backend/.env` : `EMAIL_FROM_ADDRESS=notifications@votre-domaine`, `EMAIL_FROM_NAME=ẸrùMi`, `EMAIL_REPLY_TO=` votre adresse de support. Redémarrez l'API.
6. Profitez du domaine pour le site : `FRONTEND_URL` (backend) et `REACT_APP_SITE_URL` (frontend) en `https://…`. Les e-mails afficheront alors de vrais boutons, et les liens partagés sur WhatsApp montreront l'image d'aperçu.
