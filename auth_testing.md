# Authentification — Baobab Transit

L'application prend en charge les comptes par e-mail/mot de passe et les connexions OAuth Google et Apple. Après validation du fournisseur, l'API crée un jeton JWT Baobab Transit ; aucune session ou redirection tierce n'est utilisée.

## Configuration OAuth locale

- Google Cloud Console : créer un client OAuth Web, ajouter `http://localhost:8000/api/auth/google/callback` comme URI de redirection autorisée, puis renseigner `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` et `GOOGLE_REDIRECT_URI` dans `backend/.env`.
- Apple Developer : configurer un Service ID et son Return URL HTTPS vers `/api/auth/apple/callback`, puis renseigner `APPLE_CLIENT_ID` et `APPLE_REDIRECT_URI`. Apple exige un domaine HTTPS vérifié ; le flux Apple ne peut donc pas être testé sur un localhost HTTP ordinaire.
- Les deux fournisseurs reviennent sur `FRONTEND_URL/auth/social-return` après validation.

## Vérification

1. Démarrer l'API et le frontend en local.
2. Ouvrir `/login`, choisir Google ou Apple et vérifier que l'autorisation reste sur le fournisseur correspondant.
3. Vérifier le retour vers `/client` (ou `/admin` pour un compte staff) et le chargement de `/api/auth/me`.
4. Sans identifiants fournisseur configurés, l'API doit répondre `503` et l'interface doit afficher un message, sans redirection externe.

Les identifiants de démonstration et les tests d'isolation sont configurés séparément dans l'environnement de recette.
