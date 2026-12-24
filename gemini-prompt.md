# Prompt Gemini — Scoop212

Le prompt de production est intégré au Worker : `worker/index.js`.

- `SYSTEM_PROMPT` : instructions de rédaction (FR / EN / AR, blocs `===fr===` / `===en===` / `===ar===`, règles de fidélité, HTML simple, catégories).
- `buildUserPrompt(it, extra)` : construit le message utilisateur à partir de l'article source (source, catégorie indicative, langue, date, titre, lien, catégories du flux, contenu texte tronqué).

Appel API (`callGemini`) :

```
POST https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent
x-goog-api-key: ${GEMINI_API_KEY}
Content-Type: application/json

{
  "systemInstruction": { "parts": [{ "text": SYSTEM_PROMPT }] },
  "contents": [{ "role": "user", "parts": [{ "text": userPrompt }] }],
  "generationConfig": { "temperature": 0.4, "maxOutputTokens": 16384 }
}
```

Modèles : `GEMINI_MODEL` (défaut `gemini-3.5-flash-lite`) puis modèles de secours choisis dynamiquement parmi ceux réellement disponibles pour la clé (`GET /v1beta/models`), ce qui évite les erreurs 404 « no longer available ».

Réponse attendue : blocs `===fr===`, `===en===`, `===ar===` (ou JSON `stories`), chacun avec `TITLE`, `EXCERPT`, `CATEGORY`, `READING` et `CONTENT:`. `parseStories()` accepte aussi un JSON `stories`. La longueur cible est 450–600 mots par langue ; si le texte source dépasse 1 500 caractères et que la version FR fait moins de 320 mots, un second appel est lancé.

Si `GROQ_API_KEY` est défini dans les secrets du Worker, `callGroq` est essayé en premier (`GROQ_MODEL`, défaut `llama-3.3-70b-versatile`) ; en cas d’échec (quota, panne, modèles épuisés), `callGemini` prend le relais automatiquement. Sans clé Groq, Gemini est utilisé seul.

Pour changer le ton, les catégories ou le format : modifier `SYSTEM_PROMPT` dans `worker/index.js`, puis tester avec `/__cron?key=CRON_KEY` ou l'admin → « Exécuter maintenant ».
