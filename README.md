# LE FIL — site statique automatisé

Site d'actualité brut (FR / EN / AR) sans CMS. Les articles vivent dans un seul fichier JSON, l'automatisation le met à jour via GitHub, Cloudflare Pages publie.

## Stack (100 % gratuit)

- **Site:** HTML + CSS + JS statique (ce dossier)
- **Hébergement:** Cloudflare Pages
- **Repo:** GitHub
- **Données:** `data/posts.json`
- **Automatisation:** Make.com (free tier, 1 000 opérations/mois)
- **IA:** Google Gemini API (free tier)

## Structure

```
index.html          # Accueil (lit posts.json)
category.html       # Rubrique ?cat=CULTURE|SPORT|ÉCONOMIE[&lang=fr|en|ar]
article.html        # Article ?slug=...
assets/css/screen.css
assets/js/site.js
data/posts.json     # Source de vérité de tous les articles
```

### Champs d'un article (`data/posts.json`)

```json
{
  "slug": "mon-article",
  "title": "Titre",
  "excerpt": "Chapeau court",
  "content": "<p>Paragraphe 1</p><h2>Sous-titre</h2><p>Paragraphe 2</p>",
  "category": "CULTURE",
  "lang": "fr",
  "author": "Rédaction",
  "date": "2026-12-23T09:00:00Z",
  "readingTime": "3 MIN",
  "image": "",
  "imageCaption": ""
}
```

- `content` = HTML simple (`<p>`, `<h2>`, `<blockquote>`, `<ul>`, `<a>`, `<img>`).
- `category` ∈ `CULTURE`, `SPORT`, `ÉCONOMIE`.
- `lang` ∈ `fr`, `en`, `ar`.
- `image` = URL ou chemin local (`assets/images/...`); vide → placeholder.

## Lancer en local

Ouvrir `index.html` directement ne marche pas (le navigateur bloque `fetch` en `file://`). Il faut un petit serveur :

```powershell
cd C:\Users\aiman\AppData\Local\Temp\opencode\lefil-site
python -m http.server 8080
```

Puis ouvrir `http://localhost:8080`.

## Déployer sur Cloudflare Pages

1. Créez un repo GitHub (public ou privé), poussez le contenu de ce dossier à la racine.
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git.
3. Sélectionnez le repo.
4. Build settings : **Build command** = vide, **Build output directory** = `/`.
5. Deploy. URL gratuite : `https://<nom>.pages.dev`.
6. Chaque commit sur `main` redéploie automatiquement (~30 s).

## Automatisation Make.com

Scénario unique, déclenché toutes les 15 min :

1. **RSS — Watch RSS feed items** : votre flux source (ou plusieurs).
2. **Data store — Get a record** : clé = `guid` de l'item RSS. Si trouvé → arrêter (déduplication).
3. **HTTP — POST Gemini**
   `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=...`
   Prompt : à partir du titre + lien + description RSS, produire **un JSON strict** :
   ```json
   {
     "stories": [
       { "lang": "fr", "title": "...", "excerpt": "...", "contentHtml": "<p>...</p>", "category": "CULTURE|SPORT|ÉCONOMIE", "readingTime": "3 MIN" },
       { "lang": "en", "title": "...", "excerpt": "...", "contentHtml": "<p>...</p>", "category": "...", "readingTime": "3 MIN" },
       { "lang": "ar", "title": "...", "excerpt": "...", "contentHtml": "<p>...</p>", "category": "...", "readingTime": "3 MIN" }
     ]
   }
   ```
   Règles : ton neutre, pas d'invention de faits, HTML simple uniquement.
4. **JSON — Parse** la réponse, récupérer `stories`.
5. **HTTP — GET** `https://api.github.com/repos/<owner>/<repo>/contents/data/posts.json?ref=main`
   Headers : `Authorization: Bearer <GITHUB_TOKEN>` · `Accept: application/vnd.github+json`.
6. Décoder `content` (base64) → **JSON Parse** → ajouter les nouveaux posts avec `slug` unique (`slugify(title)-lang`), `date` = maintenant, `author` = "Rédaction", `image` = image du flux si dispo.
7. **HTTP — PUT** même URL GitHub
   Body : `{ "message": "auto: nouveaux articles", "content": base64(nouveauJson), "sha": "<sha du GET>", "branch": "main" }`.
8. **Data store — Add a record** : clé = `guid`.

Où mettre le token GitHub : variable Make.com ou Data store (ne jamais le committer dans le repo).

### Optionnel : réseaux sociaux
Module suivant dans le même scénario : publier le titre + lien `https://<site>/article.html?slug=...` sur X / Facebook via leurs modules Make (tokens API gratuits).

## Limites du free tier

- Make.com : 1 000 opérations/mois → ~100–150 articles/mois (≈ 7 modules par article).
- Si le quota est atteint : migrer le même job en GitHub Actions cron (gratuit, minutes offertes) avec un script Node/Python.
- Gemini free tier : quota journalier suffisant pour un flux RSS normal.
