# Scoop212 (ex LE FIL) — site d'actualité statique automatisé (FR / EN / AR)

> Marque : **Scoop212**. Les noms techniques historiques — dépôt GitHub `lefil-site`, Worker Cloudflare `lefil-site`, URL `lefil-site.aimanelahroussi.workers.dev` — n'ont pas encore été changés.

Site statique (HTML + CSS + JS) hébergé sur Cloudflare Workers. Un cron Worker (toutes les minutes) lit 4 flux RSS en rotation, demande à Gemini de rédiger chaque sujet en FR / EN / AR, écrit les fichiers dans `data/posts/`, reconstruit `data/posts.json` et commit sur GitHub (`main`) — le déploiement suit automatiquement.

**Site en ligne :** https://lefil-site.aimanelahroussi.workers.dev

## Stack (100 % gratuit)

- **Site** : HTML + CSS + JS statique, sans build
- **Hébergement + automatisation** : Cloudflare Worker `lefil-site` (assets statiques + cron `* * * * *` + routes `/api/football`, `/api/sport`, `/sitemap.xml`, `/robots.txt`)
- **IA** : Google Gemini uniquement (`gemini-3.5-flash-lite` par défaut ; liste des modèles disponibles interrogée dynamiquement pour éviter les 404 de modèles retirés, puis jusqu’à 4 modèles essayés en cas de quota/panne).
- **Sources** : `feeds.json` (46 flux RSS/Atom FR / EN / AR). Chaque entrée supporte `priority` (défaut 5, plus haut = sélectionné plus souvent) et `enabled` (false pour désactiver sans supprimer). Sources marocaines prioritaires (priorité 8-10 : Hespress, El Botola, Le Matin, SNRT, Medias24, etc.).
- **Stockage** : GitHub (`aimanelahroussi-wq/lefil-site`, branche `main`) — pas de base de données

## Structure

```
index.html                  # Accueil (carrousel + grille) — ?lang=fr|en|ar&section=maroc|economic|sport|culture
article.html                # Article — ?slug=...&lang=...
football.html               # Classements + scores football (Botola, Ligue 1, Premier League, Liga, Serie A, LDC)
sport.html                  # Basketball (NBA) / Tennis (ATP, WTA)
legal.html                  # Mentions légales, confidentialité, contact (FR/EN/AR)
admin.html                  # Admin (mot de passe) : onglets Articles / Review / Sources
assets/css/screen.css       # Styles du site
assets/css/admin.css
assets/js/site.js           # Rendu, carrousel, i18n, SEO (canonical/OG/JSON-LD), sport, visuels de marque
assets/js/admin.js          # Admin : articles, review (images/histoires), sources & règles, automatisation
worker/index.js             # Worker : assets, gate éditorial, cron RSS→Gemini→GitHub, images v2, API, SEO
worker/team-names-ar.js     # Noms d'équipes arabes (football)
assets/img/articles/        # Photos d'articles copiées dans le repo à la publication
assets/img/cards/           # Visuels de marque Scoop212 1200×630 (1 par pilier)
data/posts/<slug>.json      # 1 fichier par article et par langue
data/posts.json             # Index de tous les articles (reconstruit par le cron)
data/pending/<id>.json      # Brouillons FR+EN+AR en attente de validation Telegram
data/queue/<hash>.json      # Articles choisis (✅) en file de génération (1 par minute)
data/jobs/<key>.json        # Histoires dont l'image doit être réparée (Review → Réparer, 1 par minute)
data/last-run.json          # Rapport du dernier run (statut, erreurs, échecs récents)
data/control.json           # { paused, runRequest, requireApproval: true } — piloté par admin.html
data/rules.json             # Règles du gate : blockKeywords + intlAllow (éditable dans Sources)
data/dismissed.json         # Hashes ignorés depuis la liste fraîche (14 jours)
data/image-log.json         # Images utilisées (anti-doublon url + SHA-256)
data/social.json            # État des posts réseaux sociaux (créé au premier post)
feeds.json                  # Flux RSS par pilier (maroc, football, economie, afrique, intl)
scripts/build-index.mjs     # data/posts/*.json → data/posts.json
scripts/test-gate.mjs       # Tests du gate éditorial et de la similarité de titres
scripts/test-image.mjs      # Tests du moteur d'images (dimensions, pré-filtres, badges Review)
wrangler.jsonc              # Config Worker (cron + assets)
```

## Secrets / variables du Worker

À définir dans Cloudflare → Worker `lefil-site` → Settings → Variables and Secrets.

| Nom | Rôle |
|---|---|
| `GEMINI_API_KEY` | **obligatoire** — seul fournisseur IA |
| `GITHUB_TOKEN` | **obligatoire** — PAT fine-grained sur `lefil-site`, Contents: Read and write |
| `ADMIN_PASSWORD` | **obligatoire pour l'admin** — mot de passe de `admin.html` (session cookie signé 12 h, jamais de token dans le navigateur) |
| `GEMINI_MODEL` | optionnel — défaut `gemini-3.5-flash-lite` |
| `CRON_KEY` | optionnel — `/__cron?key=...` pour lancer à la main |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | optionnel — alerte après 3 échecs consécutifs, message de rétablissement, et approbation des articles (boutons Publier / Rejeter) |
| `TELEGRAM_WEBHOOK_SECRET` | optionnel — secret du webhook Telegram (défaut : `CRON_KEY` si format `A-Za-z0-9_-` valide) |
| `X_ACCESS_TOKEN` | optionnel — token OAuth2 (write) pour poster sur X |
| `FB_PAGE_TOKEN` + `FB_PAGE_ID` | optionnel — Page Facebook (`/feed`) |
| `IG_BUSINESS_ID` | optionnel — compte Instagram Business lié à la Page (réutilise `FB_PAGE_TOKEN`) |

Sans secrets sociaux, le code de publication ne fait rien (aucune erreur). `GET /__debug` indique ce qui est configuré (booléens uniquement).

## Automatisation

- **Pipeline manuel uniquement** : rien n'est publié sans validation explicite (**Publier**). L'auto-publication et `/autoapprove` ont été retirées (`requireApproval` est forcé à `true` côté Worker).
- **Gate éditorial** (`evaluateItem` dans `worker/index.js`, règles dans `data/rules.json`) : 5 piliers — 🇲🇦 `maroc`, ⚽ `football`, 💰 `economie`, 🌍 `afrique`, 🌐 `intl`. Un flux `intl` n'entre que si le titre ou le début du texte (~600 caractères) cite le Maroc, une ville marocaine, les Atlas Lions, la Botola ou l'Afrique (`intlAllow`). Les mots-clés de `blockKeywords` (horoscope, promo, Harry Potter, politique française…) sont bloqués. Les dépêches sur le même événement sont regroupées (similarité de titres).
- Cron toutes les minutes :
  1. Traite d'abord un article de la file `data/queue/` (sélection ✅) → brouillon FR/EN/AR + image → `data/pending/<id>.json` + carte Telegram (Publier / Rejeter / Corriger / Changer l'image). 3 essais max.
  2. Puis un job de réparation d'image `data/jobs/` (demandé depuis Review → Réparer) : photo notée ou visuel de marque Scoop212.
  3. Toutes les 15 min (ou demande manuelle) : liste fraîche sur Telegram.
- **Liste fraîche** (toutes les 15 min, `FRESH_SLOT_MIN`) : un quart des flux en rotation (chaque flux couvert 1×/heure, limite Cloudflare de sous-requêtes), filtre du gate, exclusion des articles publiés / en attente / en file / ignorés, regroupement des doublons, top 15 avec emoji du pilier et boutons `✅ N` / `❌ Tout ignorer`. Un clic ✅ revérifie le gate et met l'article en file (`data/queue/<hash>.json`). Un clic ❌ enregistre le hash dans `data/dismissed.json` (14 jours).
- Longueur cible 450–600 mots ; relance si trop court.
- **Fiabilité** : liste de modèles Gemini filtrée sur `ListModels` (jamais de modèle retiré en secours). En cas d'échec : `data/last-run.json` est mis à jour avec `consecutiveFailures`, `recentFailures` (10 derniers), et alerte Telegram aux 3ᵉ, 10ᵉ, 20ᵉ… échecs consécutifs. Message Telegram de rétablissement après une série d'échecs.
- **Approbation via Telegram** : chaque brouillon est écrit dans `data/pending/<id>.json` (FR+EN+AR groupés) et envoyé sur Telegram avec photo + boutons. **Publier** copie l'image dans `assets/img/articles/<hash>.<ext>` (ou visuel de marque), déplace les 3 langues vers `data/posts/` (l'index se reconstruit), lance les réseaux sociaux et supprime le fichier en attente ; **Rejeter** le supprime. Sans `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`, les brouillons restent dans `data/pending/`.
  - **Trouver `TELEGRAM_CHAT_ID`** : bouton « Chat ID Telegram » dans `admin.html` (route `GET /api/telegram/chats`, protégée par le mot de passe admin), ou `GET /__telegram?key=CRON_KEY&chats=1`.
  - Le webhook Telegram est **enregistré automatiquement** par le cron (via `SITE_URL`). Manuel : `GET /__telegram?key=CRON_KEY&set=1` ; état : `GET /__telegram?key=CRON_KEY`. Secret : `TELEGRAM_WEBHOOK_SECRET` ou dérivé SHA-256 de `CRON_KEY`.
  - `FIRECRAWL_API_KEY` (optionnel) : scrappe la page source complète avant Gemini.
  - **Images v2** : candidats = `og:image` / JSON-LD de la page source → couverture du même sujet (Bing News → `og:image` d'autres médias) → Wikipédia (entités nommées seulement) → DDG / Bing / Google Images. Pré-filtres (stock, réseaux sociaux, logos, `placeholder`/`placehold.co`, `.svg/.gif`, URL < 600 px, déjà utilisée), téléchargement borné (15 Ko–1,25 Mo), dimensions lues dans l'en-tête (≥ 800×400, ratio 1,25–2,1), doublon SHA-256, puis notation vision JSON `{subject 0-100, text, screenshot, collage}` : acceptée si `subject ≥ 75`, sans texte/logo/capture/collage. On note jusqu'à 6 candidats, on garde le meilleur (arrêt si ≥ 90). Si rien ne convient → **visuel de marque Scoop212** (`assets/img/cards/card-<pilier>.jpg`), jamais de placeholder gris. Journal anti-doublon : `data/image-log.json`.
  - Commandes Telegram : `cancel` annule une correction en cours. `/autoapprove` répond que la publication est manuelle uniquement.
- **Pause / reprise / exécution immédiate** : via `admin.html` (écrit `data/control.json`) ou à la main. Le cron ignore `paused: true` (sauf `/__cron` manuel).
- **Réseaux sociaux** : après chaque publication, post max 1×/heure/plateforme (X, Facebook, Instagram), alternance FR/AR, légendes par gabarit (titre + extrait + lien + hashtags). État dans `data/social.json`.

## Admin (`admin.html`)

Connexion avec le mot de passe admin (secret Cloudflare `ADMIN_PASSWORD`). Le Worker vérifie le mot de passe, pose un cookie de session signé (`HttpOnly`, `SameSite=Strict`, 12 h) et fait les lectures/écritures GitHub côté serveur avec `GITHUB_TOKEN` — aucun token GitHub n'est saisi ni stocké dans le navigateur.

- Onglet **Articles** : panneau **Automatisation** (dernier run, échecs récents, Pause / Reprendre, Exécuter maintenant, Chat ID Telegram), liste, nouveau, modifier, supprimer.
- Onglet **Review** : histoires regroupées (FR+EN+AR = 1 ligne), vignette, badges image (`manquante`, `placeholder`, `miniature-recherche`, `doublon`, `non-verifiee`, `peu-probable`), filtres source / catégorie / badge / langue / date / recherche. Actions : **Supprimer** (toutes les langues en un commit) et **Réparer l'image** (jusqu'à 4 candidats notés par le moteur v2 + visuel de marque Scoop212). **Réparer tout (filtré)** met en file `data/jobs/` (1 histoire par minute).
- Onglet **Sources** : activer/désactiver, priorité, pilier, ajouter/retirer un flux RSS ; éditer `blockKeywords` et `intlAllow` (`data/rules.json`). Routes : `GET/POST /api/admin/sources`, `GET /api/admin/review`, `POST /api/admin/review/{delete,candidates,apply,repair-all}` — toutes protégées par la session admin.
- Site : toute image cassée retombe sur le visuel de marque du pilier (`onerror`), et un article sans image affiche aussi ce visuel.

## SEO

- `/robots.txt` et `/sitemap.xml` générés par le Worker depuis `data/posts.json` (toutes les langues + `hreflang` + `x-default`, cache 30 min).
- Page article : `canonical`, `description`, Open Graph, Twitter Card, JSON-LD `NewsArticle`, liens `hreflang` entre traductions — injectés par `site.js`.

## Publicité (AdSense)

Le code est en place mais **désactivé** : dans `assets/js/site.js`, renseigner `ADSENSE_CLIENT` (`ca-pub-…`) et `ADSENSE_SLOT`. Aucun script Google n'est chargé tant que ces valeurs sont vides. `ads.txt` est un simple commentaire à remplacer par la ligne fournie par Google après approbation. Pages légales prêtes (`legal.html`).

## Sport

- `/api/football?league=botola|ligue1|premier|laliga|seriea|ucl` : classements (Wikipédia) + scores (ESPN, LiveScore pour Botola), cache 5 min.
- `/api/sport?league=nba|atp|wta` : classements (ESPN) + matchs, cache 5 min.
- Noms d'équipes arabes : `worker/team-names-ar.js`.

## Développement local

```powershell
npx wrangler dev          # sert le site + le Worker en local
node --check worker/index.js
node --check assets/js/site.js
node --check assets/js/admin.js
node scripts/build-index.mjs   # reconstruit data/posts.json
node scripts/test-gate.mjs     # gate éditorial + similarité de titres
node scripts/test-image.mjs    # moteur d'images (dimensions, pré-filtres, badges)
```

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `Gemini HTTP 404` | Modèle retiré | Rien à faire : la liste dynamique l'exclut ; sinon changer `GEMINI_MODEL` |
| `Gemini HTTP 429` | Quota free tier | Attendre le run suivant |
| Cron en pause | `data/control.json` → `paused: true` | Admin → Reprendre le cron |
| Rien ne s'affiche | `data/posts.json` absent/corrompu | `node scripts/build-index.mjs` puis commit |
| Alerte Telegram non reçue | `TELEGRAM_*` absents ou chat ID faux | Vérifier `/__debug` et le chat ID |
