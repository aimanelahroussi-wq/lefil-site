# LE FIL â€” site statique automatisÃ©

Site d'actualitÃ© brut (FR / EN / AR) sans CMS. Un workflow GitHub Actions lit une liste de flux RSS, rÃ©Ã©crit chaque article retenu en 3 langues avec Gemini, Ã©crit `data/posts/<slug>.json`, reconstruit l'index `data/posts.json`, et Cloudflare Pages redÃ©ploie le site.

## Stack (100 % gratuit)

- **Site** : HTML + CSS + JS statique (ce dossier)
- **HÃ©bergement** : Cloudflare Pages
- **Repo + automatisation** : GitHub Actions (cron toutes les 15 min)
- **IA** : Google Gemini API (free tier)
- **Sources** : 50 flux RSS/Atom vÃ©rifiÃ©s dans `feeds.json` (FR / EN / AR, gÃ©nÃ©ral + SPORT + CULTURE + Ã‰CONOMIE)

> Make.com n'est pas utilisÃ© : son free tier (1 000 opÃ©rations/mois, 1 seul trigger par scÃ©nario) ne permet pas de surveiller autant de flux. GitHub Actions fait le mÃªme travail sans limite de minutes sur un repo public.

## Structure

```
index.html                    # Accueil (lit data/posts.json)
category.html                 # ?cat=CULTURE|SPORT|Ã‰CONOMIE[&lang=fr|en|ar]
article.html                  # ?slug=...
assets/css/screen.css
assets/js/site.js
data/posts/<slug>.json        # 1 article par fichier (Ã©crit par l'IA)
data/posts.json               # Index reconstruit automatiquement â€” ne pas Ã©diter
data/seen.json                # Articles dÃ©jÃ  lus (dÃ©duplication)
feeds.json                    # Liste des flux RSS surveillÃ©s
scripts/auto-posts.mjs        # RSS â†’ Gemini â†’ data/posts
scripts/build-index.mjs       # data/posts/*.json â†’ data/posts.json
package.json / package-lock.json
.github/workflows/auto-posts.yml   # RSS â†’ Gemini â†’ commit (toutes les 15 min)
.github/workflows/build-index.yml  # reconstruit l'index si besoin
```

### Champs d'un article (`data/posts/<slug>.json`)

```json
{
  "slug": "mon-article-a1b2c3-fr",
  "title": "Titre",
  "excerpt": "Chapeau court",
  "content": "<p>Paragraphe 1</p><h2>Sous-titre</h2><p>Paragraphe 2</p>",
  "category": "CULTURE",
  "lang": "fr",
  "author": "RÃ©daction",
  "date": "2026-12-23T09:00:00Z",
  "readingTime": "3 MIN",
  "image": "",
  "imageCaption": "",
  "sourceUrl": "https://â€¦",
  "sourceTitle": "France 24"
}
```

- `content` : HTML simple (`<p>`, `<h2>`, `<h3>`, `<blockquote>`, `<ul>`, `<li>`, `<strong>`, `<a>`).
- `category` âˆˆ `CULTURE`, `SPORT`, `Ã‰CONOMIE` ; `lang` âˆˆ `fr`, `en`, `ar`.
- `image` : URL distante trouvÃ©e dans le flux, sinon placeholder.
- `sourceUrl` : lien vers l'article d'origine, affichÃ© en bas de l'article.

## Mise en route (5 min)

1. **Uploader le contenu de ce dossier sur GitHub** (repo `lefil-site`, branche `main`). Ne pas uploader `node_modules/` (ignorÃ©).
2. **CrÃ©er la clÃ© Gemini** : https://aistudio.google.com/apikey â†’ Create API key â†’ copier.
3. **Ajouter le secret** : GitHub â†’ repo `lefil-site` â†’ Settings â†’ Secrets and variables â†’ Actions â†’ **New repository secret**
   - Name : `GEMINI_API_KEY`
   - Secret : la clÃ© Gemini
   (Optionnel : onglet Variables â†’ `GEMINI_MODEL` = `gemini-3.5-flash-lite` par dÃ©faut.)
4. **Repo public de prÃ©fÃ©rence** : GitHub Actions est illimitÃ© sur un repo public. Sur un repo privÃ©, les 2 000 min/mois offertes sont dÃ©passÃ©es Ã  1 run/15 min â†’ passer le cron de `.github/workflows/auto-posts.yml` Ã  `*/30 * * * *`.
5. **Lancer un premier test** : onglet Actions â†’ workflow **Auto posts** â†’ Run workflow. En ~1 min, 2 articles (6 fichiers FR/EN/AR) apparaissent dans `data/posts/`, `data/posts.json` est reconstruit, un commit est poussÃ©.
6. VÃ©rifier sur Cloudflare Pages (dÃ©ploiement automatique Ã  chaque commit sur `main`).

Si le run Ã©choue : Actions â†’ Auto posts â†’ cliquer sur le run â†’ lire l'Ã©tape rouge. Causes frÃ©quentes : secret `GEMINI_API_KEY` absent, quota Gemini atteint (429), flux bloquÃ© temporairement (un flux en erreur est simplement ignorÃ©).

## Automatisation

`Auto posts` tourne toutes les 15 min :

1. tÃ©lÃ©charge les 50 flux de `feeds.json` (8 en parallÃ¨le, timeout 15 s chacun) ;
2. dÃ©duplique par titre normalisÃ© + `data/seen.json`, garde les articles de moins de 36 h ;
3. sÃ©lectionne les **2 plus rÃ©cents** (max 1 par flux) pas encore vus ;
4. marque comme vus tous les articles lus (les non retenus ne seront pas publiÃ©s plus tard) ;
5. demande Ã  Gemini `gemini-3.5-flash-lite` une fiche FR + EN + AR (JSON strict, `responseMimeType: application/json`) ;
6. Ã©crit `data/posts/<slug>-<hash>-<lang>.json`, reconstruit `data/posts.json`, commit + push ;
7. Cloudflare Pages redÃ©ploie en ~30 s.

Limites free tier Gemini (2.5 Flash) : ~250 requÃªtes/jour â†’ 2 articles Ã— 96 runs = 192 requÃªtes/jour max, Ã§a tient. Modifier `MAX_PER_RUN` dans le workflow (ou les variables d'environnement en local) pour ajuster.

### Ajouter / retirer des flux

Ã‰diter `feeds.json` :

```json
{ "name": "Nom du mÃ©dia", "url": "https://exemple.com/rss", "lang": "fr", "category": "SPORT" }
```

- `category` est optionnelle (indice : `CULTURE`, `SPORT` ou `Ã‰CONOMIE`). Sans catÃ©gorie, Gemini la dÃ©duit du contenu.
- `lang` est la langue de la source (`fr`, `en`, `ar`), pas la langue de sortie (toujours les trois).

### Modifier le prompt

Le prompt systÃ¨me est dans `scripts/auto-posts.mjs` (constante `SYSTEM_PROMPT`). Voir aussi `gemini-prompt.md`.

## Test en local

```powershell
cd lefil-site
npm install
# aperÃ§u des articles qui seraient retenus, sans IA ni Ã©criture :
$env:DRY_RUN="1"; node scripts/auto-posts.mjs
# run rÃ©el :
$env:GEMINI_API_KEY="TA_CLE"; node scripts/auto-posts.mjs
node scripts/build-index.mjs
```

PrÃ©visualiser le site :

```powershell
python -m http.server 8080
```

Puis ouvrir `http://localhost:8080`.

## DÃ©ployer sur Cloudflare Pages

1. Cloudflare Dashboard â†’ Workers & Pages â†’ Create â†’ Pages â†’ Connect to Git â†’ repo `lefil-site`.
2. Build settings : **Build command** = vide, **Build output directory** = `/`.
3. Deploy. URL gratuite : `https://<nom>.pages.dev`.
4. Chaque commit sur `main` redÃ©ploie automatiquement.

## DÃ©pannage

| SymptÃ´me | Cause probable | Solution |
|---|---|---|
| `GEMINI_API_KEY manquant` | Secret absent | Ajouter le secret dans Settings â†’ Secrets â†’ Actions |
| `Gemini HTTP 429` | Quota/RPM dÃ©passÃ© (free tier ~10 req/min) | Baisser `MAX_PER_RUN`, rÃ©essayer plus tard |
| `Gemini HTTP 404` | ModÃ¨le indisponible | CrÃ©er la variable de repo `GEMINI_MODEL` avec un modÃ¨le disponible (ex. `gemini-2.0-flash`) |
| Flux Â« KO Â» dans les logs | Site qui bloque les IP datacenter | Retirer ou remplacer le flux dans `feeds.json` |
| Rien ne s'affiche sur le site | `data/posts.json` pas committÃ© | Lancer Actions â†’ Build posts index â†’ Run workflow |
