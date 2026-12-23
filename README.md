# LE FIL — site statique automatisé

Site d'actualité brut (FR / EN / AR) sans CMS. Un workflow GitHub Actions lit une liste de flux RSS, réécrit chaque article retenu en 3 langues avec Gemini, écrit `data/posts/<slug>.json`, reconstruit l'index `data/posts.json`, et Cloudflare Pages redéploie le site.

## Stack (100 % gratuit)

- **Site** : HTML + CSS + JS statique (ce dossier)
- **Hébergement** : Cloudflare Pages
- **Repo + automatisation** : GitHub Actions (cron toutes les 15 min)
- **IA** : Google Gemini API (free tier)
- **Sources** : 50 flux RSS/Atom vérifiés dans `feeds.json` (FR / EN / AR, général + SPORT + CULTURE + ÉCONOMIE)

> Make.com n'est pas utilisé : son free tier (1 000 opérations/mois, 1 seul trigger par scénario) ne permet pas de surveiller autant de flux. GitHub Actions fait le même travail sans limite de minutes sur un repo public.

## Structure

```
index.html                    # Accueil (lit data/posts.json)
category.html                 # ?cat=CULTURE|SPORT|ÉCONOMIE[&lang=fr|en|ar]
article.html                  # ?slug=...
assets/css/screen.css
assets/js/site.js
data/posts/<slug>.json        # 1 article par fichier (écrit par l'IA)
data/posts.json               # Index reconstruit automatiquement — ne pas éditer
data/seen.json                # Articles déjà lus (déduplication)
feeds.json                    # Liste des flux RSS surveillés
scripts/auto-posts.mjs        # RSS → Gemini → data/posts
scripts/build-index.mjs       # data/posts/*.json → data/posts.json
package.json / package-lock.json
.github/workflows/auto-posts.yml   # RSS → Gemini → commit (toutes les 15 min)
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
  "author": "Rédaction",
  "date": "2026-12-23T09:00:00Z",
  "readingTime": "3 MIN",
  "image": "",
  "imageCaption": "",
  "sourceUrl": "https://…",
  "sourceTitle": "France 24"
}
```

- `content` : HTML simple (`<p>`, `<h2>`, `<h3>`, `<blockquote>`, `<ul>`, `<li>`, `<strong>`, `<a>`).
- `category` ∈ `CULTURE`, `SPORT`, `ÉCONOMIE` ; `lang` ∈ `fr`, `en`, `ar`.
- `image` : URL distante trouvée dans le flux, sinon placeholder.
- `sourceUrl` : lien vers l'article d'origine, affiché en bas de l'article.

## Mise en route (5 min)

1. **Uploader le contenu de ce dossier sur GitHub** (repo `lefil-site`, branche `main`). Ne pas uploader `node_modules/` (ignoré).
2. **Créer la clé Gemini** : https://aistudio.google.com/apikey → Create API key → copier.
3. **Ajouter le secret** : GitHub → repo `lefil-site` → Settings → Secrets and variables → Actions → **New repository secret**
   - Name : `GEMINI_API_KEY`
   - Secret : la clé Gemini
   (Optionnel : onglet Variables → `GEMINI_MODEL` = `gemini-2.5-flash` par défaut.)
4. **Repo public de préférence** : GitHub Actions est illimité sur un repo public. Sur un repo privé, les 2 000 min/mois offertes sont dépassées à 1 run/15 min → passer le cron de `.github/workflows/auto-posts.yml` à `*/30 * * * *`.
5. **Lancer un premier test** : onglet Actions → workflow **Auto posts** → Run workflow. En ~1 min, 2 articles (6 fichiers FR/EN/AR) apparaissent dans `data/posts/`, `data/posts.json` est reconstruit, un commit est poussé.
6. Vérifier sur Cloudflare Pages (déploiement automatique à chaque commit sur `main`).

Si le run échoue : Actions → Auto posts → cliquer sur le run → lire l'étape rouge. Causes fréquentes : secret `GEMINI_API_KEY` absent, quota Gemini atteint (429), flux bloqué temporairement (un flux en erreur est simplement ignoré).

## Automatisation

`Auto posts` tourne toutes les 15 min :

1. télécharge les 50 flux de `feeds.json` (8 en parallèle, timeout 15 s chacun) ;
2. déduplique par titre normalisé + `data/seen.json`, garde les articles de moins de 36 h ;
3. sélectionne les **2 plus récents** (max 1 par flux) pas encore vus ;
4. marque comme vus tous les articles lus (les non retenus ne seront pas publiés plus tard) ;
5. demande à Gemini `gemini-2.5-flash` une fiche FR + EN + AR (JSON strict, `responseMimeType: application/json`) ;
6. écrit `data/posts/<slug>-<hash>-<lang>.json`, reconstruit `data/posts.json`, commit + push ;
7. Cloudflare Pages redéploie en ~30 s.

Limites free tier Gemini (2.5 Flash) : ~250 requêtes/jour → 2 articles × 96 runs = 192 requêtes/jour max, ça tient. Modifier `MAX_PER_RUN` dans le workflow (ou les variables d'environnement en local) pour ajuster.

### Ajouter / retirer des flux

Éditer `feeds.json` :

```json
{ "name": "Nom du média", "url": "https://exemple.com/rss", "lang": "fr", "category": "SPORT" }
```

- `category` est optionnelle (indice : `CULTURE`, `SPORT` ou `ÉCONOMIE`). Sans catégorie, Gemini la déduit du contenu.
- `lang` est la langue de la source (`fr`, `en`, `ar`), pas la langue de sortie (toujours les trois).

### Modifier le prompt

Le prompt système est dans `scripts/auto-posts.mjs` (constante `SYSTEM_PROMPT`). Voir aussi `gemini-prompt.md`.

## Test en local

```powershell
cd lefil-site
npm install
# aperçu des articles qui seraient retenus, sans IA ni écriture :
$env:DRY_RUN="1"; node scripts/auto-posts.mjs
# run réel :
$env:GEMINI_API_KEY="TA_CLE"; node scripts/auto-posts.mjs
node scripts/build-index.mjs
```

Prévisualiser le site :

```powershell
python -m http.server 8080
```

Puis ouvrir `http://localhost:8080`.

## Déployer sur Cloudflare Pages

1. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git → repo `lefil-site`.
2. Build settings : **Build command** = vide, **Build output directory** = `/`.
3. Deploy. URL gratuite : `https://<nom>.pages.dev`.
4. Chaque commit sur `main` redéploie automatiquement.

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `GEMINI_API_KEY manquant` | Secret absent | Ajouter le secret dans Settings → Secrets → Actions |
| `Gemini HTTP 429` | Quota/RPM dépassé (free tier ~10 req/min) | Baisser `MAX_PER_RUN`, réessayer plus tard |
| `Gemini HTTP 404` | Modèle indisponible | Créer la variable de repo `GEMINI_MODEL` avec un modèle disponible (ex. `gemini-2.0-flash`) |
| Flux « KO » dans les logs | Site qui bloque les IP datacenter | Retirer ou remplacer le flux dans `feeds.json` |
| Rien ne s'affiche sur le site | `data/posts.json` pas committé | Lancer Actions → Build posts index → Run workflow |
