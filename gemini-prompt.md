# Prompt Gemini â€” LE FIL

Le prompt utilisÃ© en production est intÃ©grÃ© dans `scripts/auto-posts.mjs` :

- `SYSTEM_PROMPT` : instructions de rÃ©daction (FR / EN / AR, JSON strict, rÃ¨gles de fidÃ©litÃ©, HTML simple, catÃ©gories).
- `buildUserPrompt(it)` : construit le message utilisateur Ã  partir de l'article RSS (source, catÃ©gorie indicative, langue, date, titre, lien, catÃ©gories du flux, contenu texte tronquÃ© Ã  5 000 caractÃ¨res).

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

RÃ©ponse attendue (`candidates[0].content.parts[*].text`, concatÃ©nÃ©s puis `JSON.parse`) :

```json
{
  "stories": [
    { "lang": "fr", "title": "â€¦", "excerpt": "â€¦", "contentHtml": "<p>â€¦</p>", "category": "CULTURE", "readingTime": "3 MIN" },
    { "lang": "en", "title": "â€¦", "excerpt": "â€¦", "contentHtml": "<p>â€¦</p>", "category": "CULTURE", "readingTime": "3 MIN" },
    { "lang": "ar", "title": "â€¦", "excerpt": "â€¦", "contentHtml": "<p>â€¦</p>", "category": "CULTURE", "readingTime": "3 MIN" }
  ]
}
```

Pour changer le ton, les catÃ©gories ou le format : modifier `SYSTEM_PROMPT` dans `scripts/auto-posts.mjs`. Tester d'abord avec `DRY_RUN=1` (sÃ©lection sans IA) puis un run rÃ©el sur 1 article (`MAX_PER_RUN=1`).
