# Mise en production — erumi.fr (Cloudflare Pages + Render + Supabase)

| Élément | Hébergeur | Adresse |
|---|---|---|
| Site (React) | Cloudflare Pages, gratuit | `https://erumi.fr` et `https://www.erumi.fr` |
| API (FastAPI) | Render, serveur continu | `https://api.erumi.fr` |
| Base de données | Supabase, projet **dédié à la production** | — |
| E-mails | Brevo | `notifications@erumi.fr` |
| Domaine | acheté chez IONOS, DNS gérés par Cloudflare | — |

Ordre conseillé : 1 → 7. Comptez 1 à 2 heures, plus l'attente de propagation DNS.

## 0. Pré-requis

Fusionner la pull request `ux/gains-rapides` dans `main` : Render et Cloudflare déploient la branche `main`. Si les projets Vercel de recette sont reliés au même dépôt, ils redéploieront aussi `main` : supprimez-les ou déconnectez-les s'ils ne servent plus.

## 1. Base Supabase de production

1. Créer un **nouveau** projet Supabase (région Europe, ex. Francfort). Ne pas réutiliser la base de recette.
2. **SQL Editor** : exécuter `supabase/migrations/20261206000000_postgres_jsonb_store.sql`.
3. **Connect > Transaction pooler** : copier l'URI, y remplacer le mot de passe. C'est `SUPABASE_DB_URL`.

## 2. API sur Render

1. Render > **New > Blueprint** > choisir le dépôt GitHub. Render lit `render.yaml` et crée le service `erumi-api` (Francfort, plan Starter).
2. Render demande les secrets marqués `sync: false` :
   - `SUPABASE_DB_URL` : l'URI de l'étape 1 ;
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD` : premier compte administrateur, créé au démarrage s'il n'existe pas (mot de passe long et unique) ;
   - `ADMIN_CONFIRMATION_EMAIL` : adresse qui reçoit les liens de confirmation (paiements, équipe) ;
   - `EMAIL_REPLY_TO` : adresse de support qui reçoit les réponses des clients ;
   - `BREVO_API_KEY` : **nouvelle** clé Brevo dédiée à la production ;
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` : connexion Google (laisser vide pour la désactiver) ;
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` : notifications push (facultatif).
   `JWT_SECRET` est généré automatiquement par Render. **Ne pas** définir `SEED_CLIENT_PASSWORD` : il créerait les comptes de démonstration.
3. Attendre le premier déploiement, puis ouvrir `https://erumi-api.onrender.com/api/` : réponse attendue `{"service":"ẸrùMi API","status":"ok"}`.
4. **Settings > Custom Domains** : ajouter `api.erumi.fr`. Render indique la cible CNAME (`erumi-api.onrender.com`).

Le plan gratuit de Render existe mais met l'API en veille après 15 minutes d'inactivité (premier chargement d'environ une minute) : à éviter pour de vrais clients.

## 3. Site sur Cloudflare Pages

1. Créer un compte Cloudflare (gratuit). **Workers & Pages > Create > Pages > Connect to Git** > choisir le dépôt.
2. Réglages de build :
   - Production branch : `main`
   - Root directory : `frontend`
   - Framework preset : Create React App (ou aucun)
   - Build command : `npm run build`
   - Build output directory : `build`
3. Variables d'environnement (Production) :
   - `REACT_APP_BACKEND_URL` = `https://api.erumi.fr`
   - `REACT_APP_SITE_URL` = `https://erumi.fr`

   Elles sont intégrées au moment du build : relancer un déploiement après toute modification.
4. La version de Node est lue dans `frontend/.node-version`, les en-têtes de sécurité et de cache dans `frontend/public/_headers`. Les routes de l'application (`/client/...`) fonctionnent sans réglage : en l'absence de `404.html`, Cloudflare Pages renvoie `index.html`.

## 4. Domaine : confier les DNS à Cloudflare

Cloudflare Pages n'accepte le domaine principal (`erumi.fr`, sans `www`) que si ses DNS sont gérés par Cloudflare.

1. Cloudflare > **Add a domain** > `erumi.fr` > plan **Free**. Cloudflare importe les enregistrements existants et affiche **deux serveurs de noms** (`xxx.ns.cloudflare.com`).
2. IONOS > **Domaines & SSL > erumi.fr > Serveurs de noms** > « Utiliser des serveurs de noms personnalisés » > saisir les deux serveurs Cloudflare. La bascule prend de quelques minutes à 24 h ; Cloudflare envoie un e-mail quand le domaine est actif.
3. Dans Cloudflare > **DNS**, supprimer les enregistrements A / AAAA / CNAME importés d'IONOS sur `@` et `www` (page de parking).
4. Pages > projet > **Custom domains** : ajouter `erumi.fr` puis `www.erumi.fr`. Cloudflare crée les enregistrements et les certificats.
5. DNS : ajouter `api` → **CNAME** → `erumi-api.onrender.com`, en **DNS only** (nuage gris) pour que Render puisse délivrer son certificat. Revenir dans Render et cliquer sur **Verify**.
6. Facultatif : rediriger `www.erumi.fr` vers `erumi.fr` (**Rules > Redirect Rules**).

## 5. E-mails (Brevo)

1. Brevo > **Expéditeurs, domaines et IP > Domaines** > ajouter `erumi.fr`.
2. Recopier les enregistrements affichés (code Brevo, DKIM, DMARC) dans **Cloudflare > DNS** (et non plus chez IONOS), en **DNS only**. Cliquer sur **Authentifier**.
3. Créer l'expéditeur `notifications@erumi.fr`.
4. Pour **recevoir** des e-mails sur `contact@erumi.fr` sans payer de boîte : **Cloudflare > Email > Email Routing** permet de les transférer gratuitement vers votre Gmail.

## 6. Connexion Google

Google Cloud Console > **APIs & Services > Credentials** > client OAuth :
- Origine JavaScript autorisée : `https://erumi.fr`
- URI de redirection autorisée : `https://api.erumi.fr/api/auth/google/callback`

## 7. Vérifications et premiers réglages

1. `https://api.erumi.fr/api/` répond `ok` ; `https://erumi.fr` affiche le site avec le cadenas HTTPS.
2. Créer un compte client, se connecter (e-mail et Google), vérifier la réception de l'e-mail de bienvenue ou de statut.
3. Se connecter avec le compte administrateur, puis dans **Paramètres** :
   - **Paiements** : saisir Wero, PayPal, IBAN et valider le lien reçu sur `ADMIN_CONFIRMATION_EMAIL` ;
   - numéro **WhatsApp** du support ;
   - tarifs, zones et adresse du hub.
4. Partager `https://erumi.fr` sur WhatsApp : l'aperçu doit afficher le logo et le titre ẸrùMi.
5. Supabase : activer les sauvegardes adaptées à votre plan.
