# Mise en production — erumi.fr (Vercel + Supabase, plans gratuits)

| Élément | Hébergeur | Adresse |
|---|---|---|
| Site (React) | Vercel, projet `erumi-web` | `https://erumi.fr` et `https://www.erumi.fr` |
| API (FastAPI) | Vercel, projet `erumi-api` | `https://api.erumi.fr` |
| Base de données | Supabase, projet `Erumi Prod` (réf. `hfueragrwoezyuhaxfxz`, Paris `eu-west-3`, PostgreSQL 17) | `db.hfueragrwoezyuhaxfxz.supabase.co` |
| E-mails | Brevo | `notifications@erumi.fr` |
| Domaine | IONOS (les DNS restent chez IONOS) | — |

> **Choix assumé** : le plan gratuit de Vercel (Hobby) est réservé à un usage non commercial. Vercel peut suspendre un projet qui ne respecte pas ces conditions. En cas de suspension, basculer vers Cloudflare Pages (site) et Render (API), ou passer Vercel en Pro.

## 0. Pré-requis

Fusionner la pull request `ux/gains-rapides` dans `main` : Vercel déploie la branche `main` en Production.

## 1. Base Supabase de production

Projet créé le 13/12/2026, distinct de la base de recette :

| Élément | Valeur |
|---|---|
| Nom | `Erumi Prod` |
| Référence (project ref) | `hfueragrwoezyuhaxfxz` |
| Région | `eu-west-3` (Paris) |
| PostgreSQL | 17 |
| Hôte direct | `db.hfueragrwoezyuhaxfxz.supabase.co` (port 5432) |
| Schéma | migration `20261206000000_postgres_jsonb_store.sql` appliquée (table `public.app_documents`, RLS active) |

**`SUPABASE_DB_URL`** : **Connect > Transaction pooler**, copier l'URI et y remplacer le mot de passe. Elle a la forme :

```
postgresql://postgres.hfueragrwoezyuhaxfxz:<MOT_DE_PASSE>@<HÔTE_POOLER>:6543/postgres?sslmode=require
```

Recopier l'hôte du pooler tel qu'affiché par Supabase (`aws-…-eu-west-3.pooler.supabase.com`). Le mot de passe n'est jamais versionné : il vit dans les variables Vercel et dans `backend/.env` en local.

Limites du plan gratuit : 500 Mo, **pas de sauvegardes automatiques** (voir étape 7), projet mis en pause après une semaine sans aucune activité.

## 2. API sur Vercel

Vercel > **Add New > Project** > le dépôt GitHub > **Root Directory : `backend`**. Vercel détecte FastAPI dans `server.py` (Python fixé par `backend/.python-version`). `backend/vercel.json` place l'API à Paris (`cdg1`), à côté de la base : sans ce réglage, Vercel l'exécute aux États-Unis et chaque requête devient nettement plus lente. Si la base change de région, adapter `regions` (Irlande `dub1`, Francfort `fra1`).

Variables (environnement **Production**) :

| Variable | Valeur |
|---|---|
| `SUPABASE_DB_URL` | URI de l'étape 1 |
| `SUPABASE_POOL_SIZE` | `1` |
| `JWT_SECRET` | longue valeur aléatoire : `python3 -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `FRONTEND_URL` | `https://erumi.fr` |
| `CORS_ORIGINS` | `https://erumi.fr,https://www.erumi.fr` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | premier administrateur, créé au démarrage s'il n'existe pas |
| `ADMIN_CONFIRMATION_EMAIL` | reçoit les liens de confirmation (paiements, équipe) |
| `BREVO_API_KEY` | **nouvelle** clé Brevo dédiée à la production |
| `EMAIL_FROM_ADDRESS` | `notifications@erumi.fr` |
| `EMAIL_FROM_NAME` | `ẸrùMi` |
| `EMAIL_REPLY_TO` | votre adresse de support (Gmail possible) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | connexion Google (vide = désactivée) |
| `GOOGLE_REDIRECT_URI` | `https://api.erumi.fr/api/auth/google/callback` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | notifications push (facultatif), `mailto:` + votre adresse |

**Ne pas** définir `SEED_CLIENT_PASSWORD` : il créerait les comptes de démonstration Awa et Koffi.

Puis **Settings > Domains** : ajouter `api.erumi.fr`.

## 3. Site sur Vercel

Second projet, même dépôt, **Root Directory : `frontend`**, preset Create React App (build `npm run build`, sortie `build`).

Variables (Production) :
- `REACT_APP_BACKEND_URL` = `https://api.erumi.fr`
- `REACT_APP_SITE_URL` = `https://erumi.fr`

Elles sont intégrées au build : redéployer après toute modification. `frontend/vercel.json` gère les routes de l'application, les en-têtes de sécurité et le cache.

**Settings > Domains** : ajouter `erumi.fr` et `www.erumi.fr` (Vercel propose de rediriger l'un vers l'autre).

## 4. DNS chez IONOS

IONOS > **Domaines & SSL > erumi.fr > DNS**. Recopier les valeurs exactes affichées par Vercel dans chaque projet (**Settings > Domains**) ; en général :

| Nom | Type | Valeur |
|---|---|---|
| `@` | A | `76.76.21.21` |
| `www` | CNAME | `cname.vercel-dns.com` |
| `api` | CNAME | `cname.vercel-dns.com` |

**Supprimer d'abord** les enregistrements A / AAAA / CNAME créés par IONOS sur `@` et `www` (page de parking), sinon Vercel ne valide pas le domaine. Garder les enregistrements MX si vous utilisez une boîte mail IONOS. Vercel délivre les certificats HTTPS une fois les DNS propagés (quelques minutes à quelques heures).

## 5. E-mails (Brevo, gratuit jusqu'à 300 par jour)

1. Brevo > **Expéditeurs, domaines et IP > Domaines** > ajouter `erumi.fr`.
2. Recopier dans le DNS IONOS les enregistrements affichés (code Brevo, DKIM, DMARC), puis **Authentifier**.
3. Créer l'expéditeur `notifications@erumi.fr`.

## 6. Connexion Google

Google Cloud Console > **APIs & Services > Credentials** > client OAuth :
- Origine JavaScript autorisée : `https://erumi.fr`
- URI de redirection autorisée : `https://api.erumi.fr/api/auth/google/callback`

## 7. Vérifications, réglages et sauvegardes

1. `https://api.erumi.fr/api/` répond `{"service":"ẸrùMi API","status":"ok"}` ; `https://erumi.fr` s'ouvre en HTTPS.
2. Créer un compte client, se connecter (e-mail et Google), envoyer un justificatif (photo de téléphone), vérifier les e-mails reçus.
3. Avec le compte administrateur, dans **Paramètres** : coordonnées de paiement (puis valider le lien reçu), numéro WhatsApp, tarifs, zones, adresse du hub.
4. Partager `https://erumi.fr` sur WhatsApp : l'aperçu doit montrer le logo et le titre ẸrùMi.
5. **Sauvegarde hebdomadaire** (le plan gratuit n'en fait pas) : depuis un ordinateur avec PostgreSQL installé (`brew install libpq`) :
   ```
   pg_dump "<URI Supabase, port 5432 : Session pooler>" --no-owner -Fc -f erumi-$(date +%F).dump
   ```
   Conserver les fichiers hors de l'ordinateur (disque externe, Drive). Ils contiennent les données des clients.

## Limites propres à Vercel (déjà prises en compte dans le code)

- **Requêtes de 4,5 Mo maximum** : les photos sont réduites dans le navigateur avant l'envoi, les PDF sont limités à 4 Mo.
- **Fonction arrêtée après la réponse** : les e-mails de statut partent avant la fin de la réponse.
- **Démarrage à froid** : la première requête après une période calme peut prendre quelques secondes.
