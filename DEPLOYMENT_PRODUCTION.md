# Mise en production — erumi.fr (Vercel + Supabase, plans gratuits)

**En ligne depuis le 13/12/2026.** Ce document décrit la configuration réelle ; les étapes restent valables pour la refaire.

| Élément | Hébergeur | Adresse |
|---|---|---|
| Site (React) | Vercel, projet `erumi-web` | `https://erumi.fr` (`www` redirige en 308 vers `erumi.fr`) |
| API (FastAPI) | Vercel, projet `erumi-api` | `https://api.erumi.fr` (aussi `https://erumi-api.vercel.app`) |
| Base de données | Supabase, projet `Erumi Prod` (réf. `hfueragrwoezyuhaxfxz`, Paris `eu-west-3`, PostgreSQL 17) | `db.hfueragrwoezyuhaxfxz.supabase.co` |
| E-mails | Brevo | `notifications@erumi.fr` |
| Domaine | IONOS (les DNS restent chez IONOS) | — |
| Connexion Google | Google Cloud, projet `Erumi` (`dazzling-pier-517612-k1`) | client OAuth `erumi.fr prod` |

> **Choix assumé** : le plan gratuit de Vercel (Hobby) est réservé à un usage non commercial. Vercel peut suspendre un projet qui ne respecte pas ces conditions. En cas de suspension, basculer vers Cloudflare Pages (site) et Render (API), ou passer Vercel en Pro.

## 0. Pré-requis

Vercel déploie la branche `main` en Production : chaque fusion dans `main` redéploie le site et l'API (et aussi les projets de recette branchés sur le même dépôt).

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

**`SUPABASE_DB_URL`** : bouton **Connect** du projet > onglet **Direct** (chaîne de connexion) > méthode **Transaction pooler** > type **URI**. Valeur :

```
postgresql://postgres.hfueragrwoezyuhaxfxz:<MOT_DE_PASSE>@aws-0-eu-west-3.pooler.supabase.com:6543/postgres?sslmode=require
```

Pièges rencontrés lors de la mise en ligne :
- L'onglet **Serveur** de la fenêtre Connect affiche `https://hfueragrwoezyuhaxfxz.supabase.co` : ce n'est **pas** l'URI de la base (l'API plante avec `invalid DSN: scheme … got 'https'`).
- Remplacer `[YOUR-PASSWORD]` **crochets compris** : un crochet restant fait échouer la lecture de l'URI (`… does not appear to be an IPv4 or IPv6 address`).
- Un mot de passe contenant `@ # / : ? [ ] %` casse l'URI : en choisir un fait uniquement de lettres et de chiffres (**Database settings > Reset database password**).

Le mot de passe n'est jamais versionné : il vit dans les variables Vercel (environnement **Production** seul) et dans `backend/.env` en local.

Limites du plan gratuit : 500 Mo, **pas de sauvegardes automatiques** (voir étape 7), projet mis en pause après une semaine sans aucune activité.

## 2. API sur Vercel

Vercel > **Add New > Project** > le dépôt GitHub > **Root Directory : `backend`**. Vercel détecte FastAPI dans `server.py` (Python fixé par `backend/.python-version`). `backend/vercel.json` place l'API à Paris (`cdg1`), à côté de la base : sans ce réglage, Vercel l'exécute aux États-Unis et chaque requête devient nettement plus lente. Si la base change de région, adapter `regions` (Irlande `dub1`, Francfort `fra1`).

Projet `erumi-api`, région `cdg1`, adresse Vercel `https://erumi-api.vercel.app`. Variables :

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
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | client OAuth de l'étape 6 (vide = connexion Google désactivée) |
| `GOOGLE_REDIRECT_URI` | `https://api.erumi.fr/api/auth/google/callback` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | notifications push (facultatif), `mailto:` + votre adresse |

**Ne pas** définir `SEED_CLIENT_PASSWORD` : il créerait les comptes de démonstration Awa et Koffi.

Une variable modifiée ne s'applique qu'au déploiement suivant : **Deployments > … > Redeploy**. Vérification : `https://erumi-api.vercel.app/api/` répond `{"service":"ẸrùMi API","status":"ok"}` ; en cas d'erreur 500, la cause est dans **Logs** (souvent `SUPABASE_DB_URL`).

Puis **Settings > Domains** : `api.erumi.fr`, environnement Production.

## 3. Site sur Vercel

Second projet, même dépôt, **Root Directory : `frontend`**, preset Create React App (build `npm run build`, sortie `build`).

Variables (Production) :
- `REACT_APP_BACKEND_URL` = `https://api.erumi.fr`
- `REACT_APP_SITE_URL` = `https://erumi.fr`

Elles sont intégrées au build : redéployer après toute modification. `frontend/vercel.json` gère les routes de l'application, les en-têtes de sécurité et le cache.

Projet `erumi-web`, adresse Vercel `https://erumi-web-nine.vercel.app`.

**Settings > Domains** :
- `erumi.fr`, environnement Production. **Décocher** « Rediriger le domaine racine vers www » : `erumi.fr` reste l'adresse principale, comme `FRONTEND_URL` et le client Google.
- `www.erumi.fr`, **Rediriger vers un autre domaine** : `erumi.fr`, redirection permanente 308.

## 4. DNS chez IONOS

IONOS > **Domaines & SSL > erumi.fr > DNS**. Vercel attribue des valeurs **propres à chaque projet** (affichées dans **Settings > Domains** en cliquant sur « Configuration invalide ») ; les anciennes valeurs génériques `76.76.21.21` / `cname.vercel-dns.com` ne sont plus celles proposées. Configuration en place :

| Nom | Type | Valeur |
|---|---|---|
| `@` | A | `216.198.79.1` |
| `www` | CNAME | `089313db2304b481.vercel-dns-017.com` |
| `api` | CNAME | `5ee584bb89265542.vercel-dns-017.com` |

L'enregistrement A `@` d'origine (`217.160.0.242`) appartenait au service IONOS « Default Site » (page de parking) : en le modifiant, IONOS propose de désactiver ce service, ce qui supprime aussi l'AAAA `2001:8d8:100f:f000::200` et le TXT `_dep_ws_mutex`. Accepter : un AAAA restant enverrait les visiteurs IPv6 sur la page de parking. Pour revenir en arrière, remettre ces valeurs.

**Ne pas toucher** aux enregistrements mail IONOS : MX `mx00` / `mx01.ionos.fr`, TXT SPF, `_dmarc`, `s1-ionos._domainkey`, `s2-ionos._domainkey`, `autodiscover`.

La propagation a pris quelques minutes ; les certificats HTTPS ont suivi automatiquement. Un ordinateur peut garder l'ancienne adresse en cache jusqu'à une heure (TTL 3600).

## 5. E-mails (Brevo, gratuit jusqu'à 300 par jour)

1. Brevo > **Expéditeurs, domaines et IP > Domaines** > ajouter `erumi.fr`.
2. Recopier dans le DNS IONOS les enregistrements affichés (code Brevo, DKIM, DMARC), puis **Authentifier**.
3. Créer l'expéditeur `notifications@erumi.fr`.

## 6. Connexion Google

Google Cloud, projet `Erumi` (identifiant `dazzling-pier-517612-k1`), **Google Auth Platform** :
- **Branding** : nom `ẸrùMi`, page d'accueil `https://erumi.fr`, domaine autorisé `erumi.fr`.
- **Audience** : Externe.
- **Clients** : `erumi.fr prod`, type Application Web.
  - Origines JavaScript autorisées : `https://erumi.fr`, `https://www.erumi.fr`
  - URI de redirection autorisée : `https://api.erumi.fr/api/auth/google/callback`

Le Client ID et le secret vont dans `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (étape 2). Google n'affiche le secret qu'à la création : s'il est perdu, en générer un nouveau dans le client.

> **À faire** : l'application est encore en état **Test** : seuls les « utilisateurs tests » déclarés dans **Audience** peuvent se connecter avec Google (100 au maximum). Pour la publier (**Audience > Publier l'application**), Google exige un lien vers une **politique de confidentialité** publique dans **Branding**, page que le site n'a pas encore. La connexion par e-mail fonctionne pour tous.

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
