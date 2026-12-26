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
admin.html                  # Admin (token GitHub en session) : articles + panneau automatisation
assets/css/screen.css       # Styles du site
assets/css/admin.css
assets/js/site.js           # Rendu, carrousel, i18n, SEO (canonical/OG/JSON-LD), sport
assets/js/admin.js          # Admin : CRUD articles + pause/reprendre/run now/état
worker/index.js             # Worker : assets, cron RSS→Gemini→GitHub, API sport, SEO, réseaux sociaux
worker/team-names-ar.js     # Noms d'équipes arabes (football)
data/posts/<slug>.json      # 1 fichier par article et par langue
data/posts.json             # Index de tous les articles (reconstruit par le cron)
data/last-run.json          # Rapport du dernier run (statut, erreurs, échecs récents)
data/control.json           # { paused, runRequest } — piloté par admin.html
data/social.json            # État des posts réseaux sociaux (créé au premier post)
feeds.json                  # Flux RSS surveillés
scripts/build-index.mjs     # data/posts/*.json → data/posts.json
wrangler.jsonc              # Config Worker (cron + assets)
```

## Secrets / variables du Worker

À définir dans Cloudflare → Worker `lefil-site` → Settings → Variables and Secrets.

| Nom | Rôle |
|---|---|
| `GEMINI_API_KEY` | **obligatoire** — seul fournisseur IA |
| `GITHUB_TOKEN` | **obligatoire** — PAT fine-grained sur `lefil-site`, Contents: Read and write |
| `GEMINI_MODEL` | optionnel — défaut `gemini-3.5-flash-lite` |
| `CRON_KEY` | optionnel — `/__cron?key=...` pour lancer à la main |
| `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | optionnel — alerte après 3 échecs consécutifs, message de rétablissement, et approbation des articles (boutons Publier / Rejeter) |
| `TELEGRAM_WEBHOOK_SECRET` | optionnel — secret du webhook Telegram (défaut : `CRON_KEY` si format `A-Za-z0-9_-` valide) |
| `X_ACCESS_TOKEN` | optionnel — token OAuth2 (write) pour poster sur X |
| `FB_PAGE_TOKEN` + `FB_PAGE_ID` | optionnel — Page Facebook (`/feed`) |
| `IG_BUSINESS_ID` | optionnel — compte Instagram Business lié à la Page (réutilise `FB_PAGE_TOKEN`) |

Sans secrets sociaux, le code de publication ne fait rien (aucune erreur). `GET /__debug` indique ce qui est configuré (booléens uniquement).

## Automatisation

- Cron toutes les minutes ; publication uniquement quand `minute UTC % 5 === 0` (`PUBLISH_MINUTE_MOD`), 1 article source par run (`MAX_POSTS_PER_RUN`).
- 4 flux par run en rotation (`FEED_BATCH`), déduplication par hash du lien source.
- **Toutes les 15 min** (`minute UTC % 15 === 0`) : le Worker interroge un quart des flux (volet rotatif 1/4 → 2/4 → 3/4 → 4/4, réparti par priorité : chaque flux est couvert une fois par heure, pour rester sous la limite Cloudflare de sous-requêtes par invocation), sélectionne les 15 articles les plus frais/pertinents et les envoie sur Telegram (liste numérotée + boutons ✅ 1…15 / ❌ Tout ignorer). Un clic ✅ met l’article en file (`data/queue/<hash>.json`, un fichier par article : plusieurs sélections simultanées ne s’écrasent pas) : le cron suivant (un article par minute) le rédige en FR/EN/AR (Gemini + image garantie) et envoie la carte d’approbation habituelle (Publier / Rejeter / Corriger / Changer l’image), ou le publie directement si l’auto-approbation est ON. Nouvelle tentative automatique jusqu’à 3 fois en cas d’échec.
- Longueur cible 450–600 mots ; relance si trop court.
- **Fiabilité** : liste de modèles Gemini filtrée sur `ListModels` (jamais de modèle retiré en secours). En cas d'échec : `data/last-run.json` est mis à jour avec `consecutiveFailures`, `recentFailures` (10 derniers), et alerte Telegram aux 3ᵉ, 10ᵉ, 20ᵉ… échecs consécutifs. Le sujet non publié sera retenté au run suivant. Message Telegram de rétablissement après une série d'échecs.
- **Approbation via Telegram** (activée par défaut : `data/control.json` → `requireApproval`, ou bouton dans `admin.html`) : chaque sujet généré est écrit dans `data/pending/<id>.json` (FR+EN+AR groupés) et envoyé sur Telegram avec deux boutons. **Publier** déplace les 3 langues vers `data/posts/` (l'index se reconstruit), lance les réseaux sociaux et supprime le fichier en attente ; **Rejeter** le supprime. Sans `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`, les sujets restent en attente dans `data/pending/`.
  - **Trouver `TELEGRAM_CHAT_ID`** : bouton « Chat ID Telegram » dans `admin.html` (route `GET /api/telegram/chats`, protégée par le token GitHub admin), ou `GET /__telegram?key=CRON_KEY&chats=1`. Écrire d'abord un message au bot (ou dans le groupe où il est ajouté), puis relancer.
  - Le webhook Telegram est **enregistré automatiquement** par le cron (via `SITE_URL`), rien à faire à la main. Manuel : `GET /__telegram?key=CRON_KEY&set=1` ; état : `GET /__telegram?key=CRON_KEY` (`getWebhookInfo`). Secret du webhook : `TELEGRAM_WEBHOOK_SECRET` ou dérivé SHA-256 de `CRON_KEY` (donc `CRON_KEY` doit être défini).
  - `requireApproval: false` → publication directe comme avant (pas de message Telegram).
  - `FIRECRAWL_API_KEY` (optionnel) : clé firecrawl.dev — le Worker scrappe la page source complète avant de la passer à Gemini, pour des articles plus complets et plus fidèles. À définir dans Cloudflare → lefil-site → Settings → Variables and Secrets.
  - Image garantie : chaque article a obligatoirement une image. Priorité au `og:image` de la page source (jamais écrasé par une `<img>` du gabarit ; les `.svg/.gif/.ico` et visuels de site type `logo`, `default_img`, `placeholder` sont ignorés), puis recherche de secours Bing News + Wikipédia + DuckDuckGo Images + Bing Images + Google Images. Chaque image est contrôlée par vision Gemini : propre (aucun texte/logo/filigrane) ET **pertinente par rapport au sujet** (réponse `OK` / `TEXTE` / `HORS_SUJET`) — une image hors sujet (animal, paysage, photo générique) est refusée ; une image pertinente mais portant un texte/logo n'est acceptée qu'en dernier repli ; sinon visuel par défaut SCOOP212. Le bouton « 🔍 Chercher une image » réapplique ce contrôle (et repart du `og:image` de la source). Aucun article n'est publié sans image.
  - Commandes Telegram : `/autoapprove on` = auto-approbation, les nouveaux articles sont publiés directement (sans carte Telegram) ; `/autoapprove off` = validation Telegram obligatoire (chaque nouvel article attend). Alias `/approval`, `/approbation` ; `/autoapprove` seul affiche l'état ; `cancel` annule une correction en cours. Menu « / » du bot : `/autoapprove_on`, `/autoapprove_off`, `/autoapprove`, `/cancel` (les formes `/autoapprove on|off` et `/approval` restent acceptées).
- **Pause / reprise / exécution immédiate** : via `admin.html` (écrit `data/control.json`) ou à la main. Le cron ignore `paused: true` (sauf `/__cron` manuel).
- **Réseaux sociaux** : après chaque publication, post max 1×/heure/plateforme (X, Facebook, Instagram), alternance FR/AR, légendes par gabarit (titre + extrait + lien + hashtags). État dans `data/social.json`.

## Admin (`admin.html`)

Connexion avec un token GitHub fine-grained (stocké en `sessionStorage`, jamais côté serveur).

- Panneau **Automatisation** : dernier run (OK/échec, modèle, fichiers publiés), nombre d'échecs consécutifs, 10 derniers échecs, bouton **Pause / Reprendre**, bouton **Exécuter maintenant** (`runRequest`, traité au passage du cron suivant).
- Articles : liste, nouveau, modifier, supprimer (commit direct sur `main`).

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
```

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `Gemini HTTP 404` | Modèle retiré | Rien à faire : la liste dynamique l'exclut ; sinon changer `GEMINI_MODEL` |
| `Gemini HTTP 429` | Quota free tier | Attendre le run suivant |
| Cron en pause | `data/control.json` → `paused: true` | Admin → Reprendre le cron |
| Rien ne s'affiche | `data/posts.json` absent/corrompu | `node scripts/build-index.mjs` puis commit |
| Alerte Telegram non reçue | `TELEGRAM_*` absents ou chat ID faux | Vérifier `/__debug` et le chat ID |
