# Prompt Gemini — LE FIL

Le prompt utilisé en production est intégré dans `scripts/auto-posts.mjs` :

- `SYSTEM_PROMPT` : instructions de rédaction (FR / EN / AR, JSON strict, règles de fidélité, HTML simple, catégories).
- `buildUserPrompt(it)` : construit le message utilisateur à partir de l'article RSS (source, catégorie indicative, langue, date, titre, lien, catégories du flux, contenu texte tronqué à 5 000 caractères).

Appel API :

```
POST https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}
Content-Type: application/json

{
  "systemInstruction": { "parts": [{ "text": SYSTEM_PROMPT }] },
  "contents": [{ "role": "user", "parts": [{ "text": userPrompt }] }],
  "generationConfig": {
    "responseMimeType": "application/json",
    "temperature": 0.4,
    "maxOutputTokens": 4096
  }
}
```

Réponse attendue (`candidates[0].content.parts[*].text`, concaténés puis `JSON.parse`) :

```json
{
  "stories": [
    { "lang": "fr", "title": "…", "excerpt": "…", "contentHtml": "<p>…</p>", "category": "CULTURE", "readingTime": "3 MIN" },
    { "lang": "en", "title": "…", "excerpt": "…", "contentHtml": "<p>…</p>", "category": "CULTURE", "readingTime": "3 MIN" },
    { "lang": "ar", "title": "…", "excerpt": "…", "contentHtml": "<p>…</p>", "category": "CULTURE", "readingTime": "3 MIN" }
  ]
}
```

Pour changer le ton, les catégories ou le format : modifier `SYSTEM_PROMPT` dans `scripts/auto-posts.mjs`. Tester d'abord avec `DRY_RUN=1` (sélection sans IA) puis un run réel sur 1 article (`MAX_PER_RUN=1`).
